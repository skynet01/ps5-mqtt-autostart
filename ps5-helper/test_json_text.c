/* cc -Wall -Wextra -Werror -o /tmp/t ps5-helper/test_json_text.c && /tmp/t */
#include <stdio.h>

#include "json_text.h"

static int failed;

static void expect(const char *json, size_t cap, const char *want) {
  char got[64];
  json_text(json, got, cap);
  if (strcmp(got, want)) {
    printf("FAIL %s: got \"%s\", want \"%s\"\n", json, got, want);
    failed = 1;
  }
}

int main(void) {
  expect("ASTRO BOT\", \"x\"", 64, "ASTRO BOT");
  expect("God of War\\u00ae\"", 64, "God of War\xC2\xAE");
  expect("God of War\xC2\xAE\"", 64, "God of War\xC2\xAE");
  expect("Marvel\\u2019s\"", 64, "Marvel\xE2\x80\x99s");
  expect("\\ud83c\\udfae!\"", 64, "\xF0\x9F\x8E\xAE!");
  expect("a\\ud83cb\"", 64, "a\xEF\xBF\xBD" "b");
  expect("a \\\"b\\\" \\\\ \\/\"", 64, "a \"b\" \\ /");
  expect("one\\ntwo\"", 64, "one two");
  expect("ab\\u00ae\"", 4, "ab"); /* no room for the whole character */
  expect("ab\xC2\xAE\"", 4, "ab");
  expect("cut \\u00", 64, "cut ");
  expect("cut \\", 64, "cut ");
  if (!failed) puts("json_text ok");
  return failed;
}
