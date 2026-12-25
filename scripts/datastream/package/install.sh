#!/usr/bin/env bash
# Installs the Datastream bot on an Ubuntu or Debian server, as a service under a user of its own. Safe to run again: it
# then updates the bot and keeps its sign-in and games. Usage: sudo bash install.sh
set -euo pipefail

# In a function, so that a download cut short runs nothing
main() {
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }

BRANCH="${BRANCH:-datastream-bridge}"
REPO=https://github.com/jk9321/Android-Netrunner-Digital
NODE=v22.24.0
ESBUILD=0.28.2
HOME_DIR=/opt/netrunner-bot
DATA_DIR=/var/lib/netrunner-bot

case "$(uname -m)" in
  x86_64) ARCH=x64 ;;
  aarch64) ARCH=arm64 ;;
  *) echo "This machine ($(uname -m)) isn't supported."; exit 1 ;;
esac

if ! command -v curl >/dev/null || ! command -v xz >/dev/null; then
  apt-get update -qq
  apt-get install -y -qq curl xz-utils ca-certificates
fi
id netrunner-bot >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin netrunner-bot
install -d -m 755 "$HOME_DIR"
install -d -m 700 -o netrunner-bot -g netrunner-bot "$DATA_DIR"

if [ "$("$HOME_DIR/node/bin/node" --version 2>/dev/null || true)" != "$NODE" ]; then
  echo "Getting Node $NODE..."
  rm -rf "$HOME_DIR/node"
  mkdir "$HOME_DIR/node"
  curl -fsSL "https://nodejs.org/dist/$NODE/node-$NODE-linux-$ARCH.tar.xz" | tar -xJ --strip-components=1 -C "$HOME_DIR/node"
fi
export PATH="$HOME_DIR/node/bin:$PATH"

echo "Getting the bot..."
BUILD="$(mktemp -d)"
trap 'rm -rf "${BUILD:-}"' EXIT
curl -fsSL "$REPO/archive/refs/heads/$BRANCH.tar.gz" | tar -xz --strip-components=1 -C "$BUILD"
bash "$BUILD/scripts/datastream/package/bundle.sh" "$HOME_DIR/bot.mjs.new" "npx --yes esbuild@$ESBUILD"
mv "$HOME_DIR/bot.mjs.new" "$HOME_DIR/bot.mjs"
cp "$BUILD/scripts/datastream/package/install.sh" "$HOME_DIR/install.sh"

cat > /etc/systemd/system/netrunner-bot.service <<UNIT
[Unit]
Description=Netrunner bot on Datastream
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=netrunner-bot
Environment=BOT_DIR=$DATA_DIR
ExecStart=$HOME_DIR/node/bin/node --max-old-space-size=1400 $HOME_DIR/bot.mjs run
Restart=always
RestartSec=10
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA_DIR

[Install]
WantedBy=multi-user.target
UNIT

cat > /usr/local/bin/netrunner-bot <<COMMAND
#!/usr/bin/env bash
# The bot's owner's commands: sign-in, token, update, log, start, stop, status
set -euo pipefail
[ "\$(id -u)" = 0 ] || exec sudo "\$0" "\$@"
bot() { (cd / && runuser -u netrunner-bot -- env BOT_DIR=$DATA_DIR $HOME_DIR/node/bin/node $HOME_DIR/bot.mjs "\$@"); }
case "\${1:-}" in
  sign-in) bot sign-in "\${2:?Add your app id: netrunner-bot sign-in app_...}" && systemctl enable --now netrunner-bot && echo "The bot is running." ;;
  token) bot token && systemctl enable --now netrunner-bot && echo "The bot is running." ;;
  update) BRANCH=$BRANCH bash $HOME_DIR/install.sh ;;
  log) journalctl -u netrunner-bot -n 50 -f -o cat ;;
  start | stop) systemctl "\$1" netrunner-bot ;;
  status) systemctl status netrunner-bot --no-pager ;;
  *) echo "netrunner-bot sign-in app_... | token | update | log | start | stop | status" ;;
esac
COMMAND
chmod 755 /usr/local/bin/netrunner-bot

systemctl daemon-reload
if systemctl is-enabled --quiet netrunner-bot 2>/dev/null; then
  systemctl restart netrunner-bot
  echo "Updated, and running again."
else
  echo "Installed. Next: netrunner-bot sign-in app_... (the app id from the site)"
fi
}

main </dev/null
