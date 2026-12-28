/* ps5-mqtt helper: a small payload the add-on sends to the PS5's ELF loader
 * (elfldr, port 9021) when it needs something the PS5's network protocols
 * can't do: list the running apps, close the running game, open an app by its
 * title id.
 *
 * It is short-lived. It listens on HELPER_PORT, answers one command per
 * connection, one connection at a time, and exits once nobody has asked
 * anything for IDLE_SECONDS (and never runs longer than MAX_SECONDS). A
 * second copy finds the port taken and exits at once.
 *
 * Every command carries a token. The add-on makes a random token when it starts
 * and writes it into TOKEN below in every copy it sends; a copy that was never given one
 * (still all zeros) refuses every command. A wrong token gets an error and
 * the helper exits, so a new copy with the right token can start.
 *
 * Protocol (one line in, one JSON line out, then the connection closes):
 *   <token> list
 *   <token> close
 *   <token> launch <TITLEID>
 *   <token> quit
 *
 * The approach (sysctl process walk + sceKernelGetAppInfo, and
 * sceSystemServiceLaunchApp / sceSystemServiceKillApp with the ShellCore
 * authid) follows the ps5-payload-dev SDK's "ps" sample and websrv
 * (John Törnblom), and ps5upload's helper (phantomptr), whose notes on
 * firmware 9.60 behaviour it relies on. No code is copied from them.
 *
 * MIT licensed, as the rest of this repository. */

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/sysctl.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <sys/types.h>
#include <sys/param.h>
#include <sys/user.h>
#include <time.h>
#include <unistd.h>

#include <ps5/kernel.h>

#include "json_text.h"

#define HELPER_PORT 9095
#define IDLE_SECONDS 60
#define MAX_SECONDS 600
#define SHELLCORE_AUTHID 0x4801000000000013L

/* The add-on finds the marker and overwrites the 32 characters after it. */
#define TOKEN_MARKER "@@PS5MQTT-HELPER-TOKEN@@"
#define TOKEN_LEN 32
__attribute__((used)) static volatile char TOKEN[] =
    TOKEN_MARKER "00000000000000000000000000000000";

/* What sceKernelGetAppInfo fills in, as measured on firmware 9.60: the app id
 * at 0 and the title id at 0x10. The rest is left alone. */
typedef struct app_info {
  uint32_t app_id;
  uint32_t unknown0;
  uint64_t unknown1;
  char title_id[16];
  char unknown2[0xe0];
} app_info_t;

typedef struct app_launch_ctx {
  uint32_t structsize;
  uint32_t user_id;
  uint32_t app_opt;
  uint64_t crash_report;
  uint32_t check_flag;
} app_launch_ctx_t;

int sceKernelGetAppInfo(pid_t pid, app_info_t *info);
int sceUserServiceInitialize(void *);
int sceUserServiceGetForegroundUser(uint32_t *user_id);
void sceUserServiceTerminate(void);
int sceSystemServiceGetAppIdOfRunningBigApp(void);
int sceSystemServiceKillApp(int app_id, int how, int reason, int core_dump);
int sceSystemServiceLaunchApp(const char *title_id, char **argv,
                              app_launch_ctx_t *ctx);

/* ---- output ---------------------------------------------------------- */

typedef struct {
  char *buf;
  size_t len, cap;
  int failed; /* out of memory: part of the reply is missing */
} out_t;

static void out_raw(out_t *o, const char *s, size_t n) {
  if (o->failed) return;
  if (o->len + n + 1 > o->cap) {
    size_t cap = o->cap ? o->cap * 2 : 4096;
    while (cap < o->len + n + 1) cap *= 2;
    char *b = realloc(o->buf, cap);
    if (!b) {
      o->failed = 1;
      return;
    }
    o->buf = b;
    o->cap = cap;
  }
  memcpy(o->buf + o->len, s, n);
  o->len += n;
  o->buf[o->len] = 0;
}

static void out_str(out_t *o, const char *s) { out_raw(o, s, strlen(s)); }

/* A JSON string from at most max bytes of s. */
static void out_json(out_t *o, const char *s, size_t max) {
  out_raw(o, "\"", 1);
  for (size_t i = 0; i < max && s[i]; i++) {
    unsigned char c = (unsigned char)s[i];
    char esc[8];
    if (c == '"' || c == '\\') {
      esc[0] = '\\';
      esc[1] = (char)c;
      out_raw(o, esc, 2);
    } else if (c < 0x20) {
      snprintf(esc, sizeof esc, "\\u%04x", c);
      out_str(o, esc);
    } else {
      out_raw(o, (const char *)&s[i], 1);
    }
  }
  out_raw(o, "\"", 1);
}

__attribute__((format(printf, 2, 3)))
static void out_fmt(out_t *o, const char *fmt, ...) {
  char tmp[256];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(tmp, sizeof tmp, fmt, ap);
  va_end(ap);
  if (n > 0) out_raw(o, tmp, (size_t)n < sizeof tmp ? (size_t)n : sizeof tmp - 1);
}

/* ---- apps -------------------------------------------------------------- */

static int valid_title_id(const char *t) {
  /* Four capital letters and five digits, e.g. PPSA01411 or CUSA00001. */
  if (strlen(t) != 9) return 0;
  for (int i = 0; i < 4; i++)
    if (t[i] < 'A' || t[i] > 'Z') return 0;
  for (int i = 4; i < 9; i++)
    if (t[i] < '0' || t[i] > '9') return 0;
  return 1;
}

/* The title's name from its param.json, preferring English. */
static void title_name(const char *tid, char *name, size_t cap) {
  static const char *dirs[] = {"/user/appmeta", "/system_ex/app",
                               "/system_data/priv/appmeta"};
  name[0] = 0;
  for (size_t d = 0; d < sizeof dirs / sizeof dirs[0]; d++) {
    char path[128];
    snprintf(path, sizeof path, "%s/%s/%sparam.json", dirs[d], tid,
             d == 1 ? "sce_sys/" : "");
    int fd = open(path, O_RDONLY);
    if (fd < 0) continue;
    char *buf = malloc(65537);
    if (!buf) {
      close(fd);
      return;
    }
    ssize_t n = read(fd, buf, 65536);
    close(fd);
    if (n <= 0) {
      free(buf);
      continue;
    }
    buf[n] = 0;
    const char *from = NULL;
    static const char *langs[] = {"\"en-US\"", "\"en-GB\"", "\"defaultLanguage\""};
    for (size_t l = 0; l < 2 && !from; l++) from = strstr(buf, langs[l]);
    if (!from) from = buf;
    const char *k = strstr(from, "\"titleName\"");
    if (!k) k = strstr(buf, "\"titleName\"");
    if (k) {
      const char *q = strchr(k + 11, '"');
      if (q) json_text(q + 1, name, cap);
    }
    free(buf);
    if (name[0]) return;
  }
}

/* The pid and title id of the process with app_id, or -1. */
static pid_t find_app(uint32_t app_id, char *tid_out) {
  int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PROC, 0};
  size_t size = 0;
  if (sysctl(mib, 4, NULL, &size, NULL, 0) || !size) return -1;
  size += size / 4;
  char *buf = malloc(size);
  if (!buf) return -1;
  if (sysctl(mib, 4, buf, &size, NULL, 0)) {
    free(buf);
    return -1;
  }
  pid_t found = -1;
  for (char *p = buf; p + sizeof(int) <= buf + size;) {
    struct kinfo_proc *ki = (struct kinfo_proc *)p;
    if (ki->ki_structsize <= 0) break;
    p += ki->ki_structsize;
    app_info_t info;
    memset(&info, 0, sizeof info);
    if (sceKernelGetAppInfo(ki->ki_pid, &info)) continue;
    if (info.app_id == app_id) {
      found = ki->ki_pid;
      if (tid_out) {
        memcpy(tid_out, info.title_id, 9);
        tid_out[9] = 0;
      }
      break;
    }
  }
  free(buf);
  return found;
}

static void cmd_list(out_t *o) {
  int big = sceSystemServiceGetAppIdOfRunningBigApp();
  int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PROC, 0};
  size_t size = 0;
  if (sysctl(mib, 4, NULL, &size, NULL, 0) || !size) {
    out_fmt(o, "{\"ok\":false,\"error\":\"sysctl failed: %d\"}", errno);
    return;
  }
  size += size / 4;
  char *buf = malloc(size);
  if (!buf || sysctl(mib, 4, buf, &size, NULL, 0)) {
    free(buf);
    out_fmt(o, "{\"ok\":false,\"error\":\"sysctl failed: %d\"}", errno);
    return;
  }
  char running[16] = "";
  char running_name[128] = "";
  out_t apps = {0};
  int first = 1;
  for (char *p = buf; p + sizeof(int) <= buf + size;) {
    struct kinfo_proc *ki = (struct kinfo_proc *)p;
    if (ki->ki_structsize <= 0) break;
    p += ki->ki_structsize;
    app_info_t info;
    memset(&info, 0, sizeof info);
    if (sceKernelGetAppInfo(ki->ki_pid, &info) || !info.app_id) continue;
    char tid[16];
    memcpy(tid, info.title_id, 9);
    tid[9] = 0;
    if (!valid_title_id(tid)) continue;
    int system = strncmp(tid, "NPXS", 4) == 0;
    char name[128];
    title_name(tid, name, sizeof name);
    int is_big = big > 0 && (uint32_t)big == info.app_id;
    if (is_big) {
      strcpy(running, tid);
      snprintf(running_name, sizeof running_name, "%s", name);
    }
    out_str(&apps, first ? "" : ",");
    first = 0;
    out_fmt(&apps, "{\"pid\":%d,\"app_id\":%u,\"title_id\":\"%s\",\"name\":",
            (int)ki->ki_pid, info.app_id, tid);
    out_json(&apps, name[0] ? name : ki->ki_comm, name[0] ? sizeof name : sizeof ki->ki_comm);
    out_fmt(&apps, ",\"kind\":\"%s\",\"game\":%s}", system ? "system" : "app",
            is_big ? "true" : "false");
  }
  free(buf);
  out_str(o, "{\"ok\":true,\"running\":");
  if (running[0]) {
    out_fmt(o, "{\"title_id\":\"%s\",\"name\":", running);
    out_json(o, running_name[0] ? running_name : running, 128);
    out_str(o, "}");
  } else {
    out_str(o, "null");
  }
  out_str(o, ",\"apps\":[");
  if (apps.buf) out_str(o, apps.buf);
  if (apps.failed) o->failed = 1;
  out_str(o, "]}");
  free(apps.buf);
}

/* Closes the running game and waits until it is gone. Returns 0 once it is;
 * otherwise writes the error reply. tid gets its title id, how the way it was
 * closed. */
static int close_big_app(out_t *o, int big, char *tid, const char **how) {
  pid_t pid = find_app((uint32_t)big, tid);
  int err = sceSystemServiceKillApp(big, -1, 0, 0);
  *how = "system";
  if (err && pid > 1) {
    /* The system refused: end the process instead. */
    *how = "kill";
    err = kill(pid, SIGKILL) ? errno : 0;
  }
  if (err) {
    out_fmt(o, "{\"ok\":false,\"error\":\"could not close %s: 0x%x\"}", tid, (unsigned)err);
    return -1;
  }
  for (int i = 0; i < 50; i++) {
    if (sceSystemServiceGetAppIdOfRunningBigApp() != big) return 0;
    usleep(100000);
  }
  if (sceSystemServiceGetAppIdOfRunningBigApp() != big) return 0;
  out_fmt(o, "{\"ok\":false,\"error\":\"%s is still open after 5 seconds\"}", tid);
  return -1;
}

static void cmd_close(out_t *o) {
  int big = sceSystemServiceGetAppIdOfRunningBigApp();
  if (big <= 0) {
    out_str(o, "{\"ok\":true,\"closed\":null}");
    return;
  }
  char tid[16] = "";
  const char *how;
  if (close_big_app(o, big, tid, &how)) return;
  out_fmt(o, "{\"ok\":true,\"closed\":\"%s\",\"how\":\"%s\"}", tid, how);
}

static void cmd_launch(out_t *o, const char *tid) {
  if (!valid_title_id(tid)) {
    out_str(o, "{\"ok\":false,\"error\":\"not a title id\"}");
    return;
  }
  app_launch_ctx_t ctx;
  memset(&ctx, 0, sizeof ctx);
  ctx.structsize = sizeof ctx;
  if (sceUserServiceGetForegroundUser(&ctx.user_id) || !ctx.user_id ||
      ctx.user_id == 0xFFFFFFFFu) {
    out_str(o, "{\"ok\":false,\"error\":\"nobody is signed in on the PS5\"}");
    return;
  }
  int big = sceSystemServiceGetAppIdOfRunningBigApp();
  if (big > 0) {
    char running[16] = "";
    if (find_app((uint32_t)big, running) < 0) {
      if (sceSystemServiceGetAppIdOfRunningBigApp() == big) {
        /* It could be the title asked for: don't close it on a guess. */
        out_str(o, "{\"ok\":false,\"error\":\"could not tell which app is running\"}");
        return;
      }
      /* It just closed by itself. */
    } else if (strcmp(running, tid) != 0) {
      /* Another game is running: the PS5 opens one game at a time. */
      const char *how;
      if (close_big_app(o, big, running, &how)) return;
    }
  }
  char *argv[1] = {NULL};
  int rc = sceSystemServiceLaunchApp(tid, argv, &ctx);
  if (rc < 0) {
    out_fmt(o, "{\"ok\":false,\"error\":\"the PS5 refused to open %s: 0x%x\"}", tid,
            (unsigned)rc);
    return;
  }
  out_fmt(o, "{\"ok\":true,\"launched\":\"%s\",\"app_id\":%d}", tid, rc);
}

/* ---- server -------------------------------------------------------------- */

static int token_ok(const char *got) {
  const volatile char *want = TOKEN + sizeof(TOKEN_MARKER) - 1;
  int unset = 1, same = 1;
  for (int i = 0; i < TOKEN_LEN; i++) {
    if (want[i] != '0') unset = 0;
    if (got[i] != want[i]) same = 0;
  }
  return !unset && same && got[TOKEN_LEN] == ' ';
}

/* Read one line (up to cap-1 bytes) within a few seconds. -1 when it doesn't
 * end in time: half a command is never run. */
static int read_line(int fd, char *line, size_t cap) {
  size_t n = 0;
  time_t until = time(NULL) + 5;
  while (n + 1 < cap && time(NULL) <= until) {
    fd_set rf;
    FD_ZERO(&rf);
    FD_SET(fd, &rf);
    struct timeval tv = {1, 0};
    if (select(fd + 1, &rf, NULL, NULL, &tv) <= 0) continue;
    ssize_t r = read(fd, line + n, 1);
    if (r <= 0) break;
    if (line[n] == '\n' || line[n] == '\r') {
      line[n] = 0;
      return (int)n;
    }
    n++;
  }
  return -1;
}

/* 1 when the helper should exit after this connection. */
static int serve(int fd) {
  char line[128];
  out_t o = {0};
  int quit = 0;
  if (read_line(fd, line, sizeof line) < 0) {
    close(fd);
    return 0;
  }
  if (!token_ok(line)) {
    out_str(&o, "{\"ok\":false,\"error\":\"wrong token\"}");
    quit = 1;
  } else {
    const char *cmd = line + TOKEN_LEN + 1;
    if (!strcmp(cmd, "list")) cmd_list(&o);
    else if (!strcmp(cmd, "close")) cmd_close(&o);
    else if (!strncmp(cmd, "launch ", 7)) cmd_launch(&o, cmd + 7);
    else if (!strcmp(cmd, "quit")) {
      out_str(&o, "{\"ok\":true}");
      quit = 1;
    } else out_str(&o, "{\"ok\":false,\"error\":\"unknown command\"}");
  }
  out_str(&o, "\n");
  static const char no_memory[] = "{\"ok\":false,\"error\":\"out of memory\"}\n";
  const char *reply = o.failed ? no_memory : o.buf;
  size_t len = o.failed ? sizeof no_memory - 1 : o.len;
  /* A client that never reads its reply must not keep the helper running:
   * five seconds for all of it. */
  time_t until = time(NULL) + 5;
  for (size_t off = 0; off < len;) {
    struct timeval left = {until - time(NULL), 0};
    if (left.tv_sec <= 0) break; /* 0 would mean no limit */
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &left, sizeof left);
    ssize_t w = write(fd, reply + off, len - off);
    if (w <= 0) break;
    off += (size_t)w;
  }
  free(o.buf);
  close(fd);
  return quit;
}

int main(void) {
  signal(SIGPIPE, SIG_IGN);
  syscall(SYS_thr_set_name, -1, "ps5-mqtt-helper.elf");

  int s = socket(AF_INET, SOCK_STREAM, 0);
  if (s < 0) return 1;
  int one = 1;
  setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
  struct sockaddr_in addr;
  memset(&addr, 0, sizeof addr);
  addr.sin_family = AF_INET;
  addr.sin_port = htons(HELPER_PORT);
  addr.sin_addr.s_addr = htonl(INADDR_ANY);
  if (bind(s, (struct sockaddr *)&addr, sizeof addr) || listen(s, 1)) {
    /* Another copy is running. */
    close(s);
    return 0;
  }

  if (sceUserServiceInitialize(0)) {
    /* Already initialised in this process is fine. */
  }
  kernel_set_ucred_authid(-1, SHELLCORE_AUTHID);

  time_t started = time(NULL), last = started;
  for (;;) {
    time_t now = time(NULL);
    if (now - last >= IDLE_SECONDS || now - started >= MAX_SECONDS) break;
    fd_set rf;
    FD_ZERO(&rf);
    FD_SET(s, &rf);
    struct timeval tv = {1, 0};
    if (select(s + 1, &rf, NULL, NULL, &tv) <= 0) continue;
    int c = accept(s, NULL, NULL);
    if (c < 0) continue;
    last = time(NULL);
    if (serve(c)) break;
    last = time(NULL);
  }
  close(s);
  sceUserServiceTerminate();
  return 0;
}
