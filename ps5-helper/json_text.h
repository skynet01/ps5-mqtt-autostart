/* Reads a JSON string into UTF-8. Kept apart from main.c so it can be tested
 * on any machine (test_json_text.c). MIT licensed. */
#ifndef JSON_TEXT_H
#define JSON_TEXT_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

/* The four hex digits at s, or -1. Stops at the end of the string. */
static int32_t json_hex4(const char *s) {
  int32_t v = 0;
  for (int i = 0; i < 4; i++) {
    char c = s[i];
    if (c >= '0' && c <= '9') v = v * 16 + (c - '0');
    else if (c >= 'a' && c <= 'f') v = v * 16 + (c - 'a' + 10);
    else if (c >= 'A' && c <= 'F') v = v * 16 + (c - 'A' + 10);
    else return -1;
  }
  return v;
}

static size_t json_utf8(uint32_t cp, char *out) {
  if (cp < 0x80) {
    out[0] = (char)cp;
    return 1;
  }
  if (cp < 0x800) {
    out[0] = (char)(0xC0 | (cp >> 6));
    out[1] = (char)(0x80 | (cp & 0x3F));
    return 2;
  }
  if (cp < 0x10000) {
    out[0] = (char)(0xE0 | (cp >> 12));
    out[1] = (char)(0x80 | ((cp >> 6) & 0x3F));
    out[2] = (char)(0x80 | (cp & 0x3F));
    return 3;
  }
  out[0] = (char)(0xF0 | (cp >> 18));
  out[1] = (char)(0x80 | ((cp >> 12) & 0x3F));
  out[2] = (char)(0x80 | ((cp >> 6) & 0x3F));
  out[3] = (char)(0x80 | (cp & 0x3F));
  return 4;
}

/* Decodes the JSON string whose opening quote is just before s into out, at
 * most cap-1 bytes, never ending inside a character. */
static void json_text(const char *s, char *out, size_t cap) {
  size_t n = 0;
  while (*s && *s != '"') {
    char unit[4];
    size_t len;
    if (*s != '\\') {
      /* A byte as it is, with the UTF-8 continuation bytes that follow it. */
      len = 0;
      do unit[len++] = *s++;
      while (len < sizeof unit && ((unsigned char)*s & 0xC0) == 0x80);
    } else if (s[1] == 'u') {
      int32_t hi = json_hex4(s + 2);
      if (hi < 0) break; /* not JSON */
      s += 6;
      uint32_t cp = (uint32_t)hi;
      if (hi >= 0xD800 && hi < 0xDC00 && s[0] == '\\' && s[1] == 'u') {
        int32_t lo = json_hex4(s + 2);
        if (lo >= 0xDC00 && lo < 0xE000) {
          cp = 0x10000 + (((uint32_t)hi - 0xD800) << 10) + ((uint32_t)lo - 0xDC00);
          s += 6;
        }
      }
      if (cp >= 0xD800 && cp < 0xE000) cp = 0xFFFD; /* half a pair */
      if (!cp) continue;
      len = json_utf8(cp, unit);
    } else {
      if (!s[1]) break;
      /* \b \f \n \r \t have no place in a name; the rest stand for themselves. */
      unit[0] = strchr("bfnrt", s[1]) ? ' ' : s[1];
      len = 1;
      s += 2;
    }
    if (n + len >= cap) break;
    memcpy(out + n, unit, len);
    n += len;
  }
  out[n] = 0;
}

#endif
