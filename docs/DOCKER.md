# Running PS5 MQTT Autoloader in Docker (Home Assistant Container)

Use this if you run Home Assistant in a container instead of Home Assistant OS
or Supervised. Docker builds the image from this repository, so there is no
image registry to pull from.

## Before you start

- A Linux Docker host. The container needs `network_mode: host` to find and
  wake your consoles, and Docker only offers that on Linux.
- An MQTT broker, with MQTT discovery turned on in Home Assistant.
- arm64 or amd64. On amd64, Reactor is the official release build, so title
  matching is exact only ("Starts with" needs the arm64 build).

## Set it up

Make a folder with a `config` folder and a `docker-compose.yml` in it:

```
ps5-mqtt/
├── config/
└── docker-compose.yml
```

```yaml
services:
  ps5-mqtt:
    container_name: ps5-mqtt
    build:
      context: https://github.com/skynet01/ps5-mqtt-autostart.git#minion-autostart
      dockerfile: docker/Dockerfile
    image: ps5-mqtt-autoloader:local
    network_mode: host # required
    restart: unless-stopped
    volumes:
      - ./config:/config # credentials, options.json, screenshots
    environment:
      - MQTT_HOST=192.168.1.10 # your broker
      - MQTT_PORT=1883
      - MQTT_USERNAME=mqttuser
      - MQTT_PASSWORD=mqttpassword
      # Optional: lets PS5 Status checking watch Home Assistant entities.
      # Create a long-lived access token in your Home Assistant profile.
      - HOME_ASSISTANT_URL=http://192.168.1.20:8123
      - HOME_ASSISTANT_TOKEN=your_long_lived_token
```

Start it:

```sh
docker compose up -d --build
```

Then open `http://<docker host>:8645`, sign in to each PS5 for Remote Play,
and the consoles show up in Home Assistant through MQTT discovery.

## Settings

Upstream's environment variables still work: `DEVICE_CHECK_INTERVAL`,
`DEVICE_DISCOVERY_INTERVAL`, `ACCOUNT_CHECK_INTERVAL`,
`ACCOUNT_IDLE_CHECK_INTERVAL`, `INCLUDE_PS4_DEVICES`, `LOGIN_PASSCODE`,
`PSN_ACCOUNTS`, `DISCOVERY_TOPIC` and `DEBUG`.

This fork's settings go in `config/options.json`, in the same format as the
add-on's Configuration tab (see the [main README](../README.md#settings) for
what each one does). Leave out what you don't need:

```json
{
  "autostart": {
    "enabled": true,
    "tab": "Media",
    "title": "My App",
    "title_match": "Starts with",
    "delay_seconds": 0,
    "probe_port": 0,
    "verify_seconds": 30,
    "go_to_games": true,
    "restart_if_port_closed": false
  },
  "smart_check": {
    "enabled": true,
    "idle_interval": 60000,
    "boost_duration": 180000,
    "triggers": [
      {
        "entity_id": "media_player.receiver",
        "attribute": "source",
        "value": "PS5"
      }
    ]
  },
  "ps5": { "power_off": "Rest mode" },
  "advanced": { "device_check_interval": 5000 }
}
```

Restart the container after editing it (`docker compose restart`).

Status-check triggers need `HOME_ASSISTANT_URL` and `HOME_ASSISTANT_TOKEN`.
Without them, have a Home Assistant automation publish anything to
`ps5-mqtt/check_now` instead.

## Updating

```sh
docker compose build --pull --no-cache && docker compose up -d
```
