#!/usr/bin/env bash
# One-time setup of automatic deployment on a TEST server that already runs Odin (install.sh install): the command
# /usr/local/sbin/odin-deploy, the user that builds, a sudo rule that lets ONE user start exactly that command without
# arguments, and a read-only repository token that only root can read. Run it again when odin-deploy or install.sh change.
#   sudo bash install/setup-ci-deploy.sh --repo URL --branch develop|master [--runner-user gitea-runner]
# The token is asked, or read from standard input.
set -Eeuo pipefail
die() { echo "error: $*" >&2; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
ETC=/etc/odin-ns-manager
REPO='' BRANCH='' RUNNER_USER=gitea-runner
while [ $# -gt 0 ]; do
    case "$1" in
        --repo) REPO=${2:?}; shift 2 ;;
        --branch) BRANCH=${2:?}; shift 2 ;;
        --runner-user) RUNNER_USER=${2:?}; shift 2 ;;
        *) die "usage: sudo bash install/setup-ci-deploy.sh --repo URL --branch NAME [--runner-user USER]" ;;
    esac
done
[ "$(id -u)" = 0 ] || die "run as root"
[[ "$REPO" =~ ^(https|file)://[A-Za-z0-9./_:-]+$ ]] || die "--repo must be an https address without a user name or token"
[[ "$BRANCH" =~ ^[A-Za-z0-9._/-]+$ ]] || die "--branch is needed"
[[ "$RUNNER_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] && id "$RUNNER_USER" >/dev/null 2>&1 || die "no such user: $RUNNER_USER"
for tool in git sudo visudo runuser pkill flock npm node; do command -v "$tool" >/dev/null || die "$tool is missing"; done
[ -f /opt/odin-ns-manager/package.json ] || die "Odin is not installed here: install it with install.sh first"
if [ -t 0 ]; then read -r -s -p "Read-only repository token: " token; echo; else read -r token; fi
[ -n "$token" ] || die "no token given"

id odin-build >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin odin-build
install -d -m 755 "$ETC"
(umask 077 && printf '%s\n' "$token" > "$ETC/deploy-token")
unset token
chown root:root "$ETC/deploy-token"
chmod 600 "$ETC/deploy-token"
printf 'REPO=%s\nBRANCH=%s\n' "$REPO" "$BRANCH" > "$ETC/deploy.conf"
chmod 644 "$ETC/deploy.conf"
# what runs as root is installed here, owned by root: a push can not change it
install -d -o root -g root -m 755 /usr/local/lib/odin-deploy
install -o root -g root -m 755 "$HERE/install.sh" /usr/local/lib/odin-deploy/install.sh
install -o root -g root -m 755 "$HERE/odin-deploy" /usr/local/sbin/odin-deploy
rule=$(mktemp)
# the "" means: only without arguments
printf '%s ALL=(root) NOPASSWD: /usr/local/sbin/odin-deploy ""\n' "$RUNNER_USER" > "$rule"
visudo -cqf "$rule" || { rm -f "$rule"; die "the sudo rule is not valid"; }
install -o root -g root -m 440 "$rule" /etc/sudoers.d/odin-deploy
rm -f "$rule"
echo "ready: $RUNNER_USER may run: sudo -n /usr/local/sbin/odin-deploy   ($BRANCH of $REPO)"
