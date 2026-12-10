#!/bin/sh
# The replica set step of install.sh (AES-38) against a throwaway MongoDB container (Docker; port 27019, container
# odin-mongo-rstest, removed afterwards). Scenarios: standalone (with data: made a replica set, the data kept),
# uninitiated (started with --replSet, not set up: an interrupted run, finished), auth (asks for a password: left as
# it is). cut-renamed, cut-stopped, cut-made: the change of a standalone container was cut off after renaming the
# container, after stopping it, after making the new one (cut-made: running, cut-created: made but never started,
# cut-made-stopped: stopped; cut-old-running: made, the one before still running; cut-broken: made, can not start);
# the next run finishes it with the data and the port binding of the container before, and removes that. Each runs
# the step twice (the second must change nothing).
# STUB=fail or STUB=empty: in the first run, Docker's answer whether the container before runs fails or is empty; then
# nothing may start next to it (the step changes nothing, or puts the one before back), and the second run finishes.
#   STUB=fail sh test/install/replica-set-docker.sh cut-created mongo:8
#   sh test/install/replica-set-docker.sh standalone mongo:8
#   sh test/install/replica-set-docker.sh uninitiated mongo:4.4.18      (the MongoDB of processors without AVX)
INSTALL=$(dirname "$0")/../../install/install.sh
set -- "$INSTALL" "$@"
set -u
INSTALL=$1; SCENARIO=$2; IMAGE=$3
WORK=$(mktemp -d)
# everything of install.sh up to the dispatch of its command
sed '/^trap .printf "\\nStopped/,$d' "$INSTALL" > "$WORK/lib.sh"
export ODIN_ETC_DIR="$WORK/etc" ODIN_INSTALL_TEST=1
mkdir -p "$WORK/etc"
set -- --yes
. "$WORK/lib.sh"
CONTAINER=odin-mongo-rstest; VOLUME=odin-mongo-rstest-data; DOCKER_PUBLISH=127.0.0.1:27019:27017
ASSUME_YES=1
state_set MONGO docker
OLD="$CONTAINER-before-replica-set"
docker rm -f "$CONTAINER" "$OLD" >/dev/null 2>&1 || true; docker volume rm "$VOLUME" >/dev/null 2>&1 || true
docker volume create "$VOLUME" >/dev/null
case $SCENARIO in
    standalone|cut-*) docker run -d --name "$CONTAINER" -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" "$IMAGE" >/dev/null ;;
    uninitiated) docker run -d --name "$CONTAINER" -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" "$IMAGE" --replSet "$REPLICA_SET" >/dev/null ;;
    auth) docker run -d --name "$CONTAINER" -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" -e MONGO_INITDB_ROOT_USERNAME=root -e MONGO_INITDB_ROOT_PASSWORD=secret-for-test "$IMAGE" >/dev/null ;;
esac
mongo_wait_state standalone uninitiated error:13 >/dev/null || true
# some data, written before (not for auth)
case $SCENARIO in auth|uninitiated) ;; *) mongo_eval 'db.getSiblingDB("odin").zones.insertOne({ name: "kept.example" }); print("written")' >/dev/null || true ;; esac
echo "before: $(mongo_state)  args: $(docker inspect -f '{{join .Args " "}}' "$CONTAINER")"
# the cut-off runs, as far as they came
case $SCENARIO in
    cut-renamed) docker rename "$CONTAINER" "$OLD" ;;
    cut-stopped) docker rename "$CONTAINER" "$OLD"; docker stop "$OLD" >/dev/null ;;
    cut-made|cut-made-stopped) docker rename "$CONTAINER" "$OLD"; docker stop "$OLD" >/dev/null
        docker run -d --name "$CONTAINER" --restart unless-stopped -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" "$IMAGE" --replSet "$REPLICA_SET" >/dev/null
        [ "$SCENARIO" = cut-made ] || docker stop "$CONTAINER" >/dev/null ;;
    cut-created) docker rename "$CONTAINER" "$OLD"; docker stop "$OLD" >/dev/null
        docker create --name "$CONTAINER" --restart unless-stopped -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" "$IMAGE" --replSet "$REPLICA_SET" >/dev/null ;;
    cut-broken) docker rename "$CONTAINER" "$OLD"; docker stop "$OLD" >/dev/null
        # a replacement that can not start: the one before is put back, then the run makes the replica set anew
        docker create --name "$CONTAINER" --entrypoint /no-such-program -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" "$IMAGE" >/dev/null ;;
    cut-old-running) docker rename "$CONTAINER" "$OLD"
        docker create --name "$CONTAINER" --restart unless-stopped -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" "$IMAGE" --replSet "$REPLICA_SET" >/dev/null ;;
esac
case $SCENARIO in cut-*)
    echo "cut:    $(docker ps -a --filter "name=^$CONTAINER" --format '{{.Names}}={{.State}}' | sort | tr '\n' ' ')"
    # the port is to come from the container before, not from the setting
    DOCKER_PUBLISH=127.0.0.1:27098:27017 ;;
esac
if [ -n "${STUB:-}" ]; then
    docker() {
        if [ "$1" = inspect ] && [ "$3" = '{{.State.Running}}' ] && [ "$4" = "$OLD" ]; then
            [ "$STUB" = empty ] && return 0
            echo "Error: stubbed failure" >&2; return 1
        fi
        command docker "$@"
    }
fi
replica_set
unset -f docker
echo "states: $(command docker ps -a --filter "name=^$CONTAINER" --format '{{.Names}}={{.State}}' | sort | tr '\n' ' ')"
echo "after:  $(mongo_state)  args: $(docker inspect -f '{{join .Args " "}}' "$CONTAINER")  port: $(docker_publish_of "$CONTAINER")  before: $(docker inspect "$OLD" >/dev/null 2>&1 && echo kept || echo removed)"
[ "$SCENARIO" = auth ] || echo "data:   $(mongo_eval 'print(db.getSiblingDB("odin").zones.countDocuments({ name: "kept.example" }))' | tail -n 1)"
echo "== second run"
replica_set
echo "after:  $(mongo_state)"
case $SCENARIO in auth|uninitiated) ;; *) echo "data:   $(mongo_eval 'print(db.getSiblingDB("odin").zones.countDocuments({ name: "kept.example" }))' | tail -n 1)  before: $(docker inspect "$OLD" >/dev/null 2>&1 && echo kept || echo removed)" ;; esac
docker rm -f "$CONTAINER" "$OLD" >/dev/null 2>&1; docker volume rm "$VOLUME" >/dev/null
rm -rf "$WORK"
