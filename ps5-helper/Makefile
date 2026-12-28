# Builds ps5-mqtt-helper.elf with the PS5 payload SDK
# (https://github.com/ps5-payload-dev/sdk, release v0.50: see build.sh).
ifdef PS5_PAYLOAD_SDK
    include $(PS5_PAYLOAD_SDK)/toolchain/prospero.mk
else
    $(error PS5_PAYLOAD_SDK is undefined)
endif

ELF := ps5-mqtt-helper.elf

CFLAGS := -Wall -Wextra -Werror -O2
LDLIBS := -lSceSystemService -lSceUserService

all: $(ELF)

$(ELF): main.c json_text.h
	$(CC) $(CFLAGS) -o $@ $< $(LDLIBS)
	$(STRIP) $@ 2>/dev/null || true

clean:
	rm -f $(ELF)
