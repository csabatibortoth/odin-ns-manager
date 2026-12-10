#!/bin/sh
# The replica set step of install.sh (AES-38) against a throwaway MongoDB container (Docker; port 27019, container
# odin-mongo-rstest, removed afterwards). Scenarios: standalone (with data: made a replica set, the data kept),
# uninitiated (started with --replSet, not set up: an interrupted run, finished), auth (asks for a password: left as
# it is). Each runs the step twice (the second must change nothing).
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
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; docker volume rm "$VOLUME" >/dev/null 2>&1 || true
docker volume create "$VOLUME" >/dev/null
case $SCENARIO in
    standalone) docker run -d --name "$CONTAINER" -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" "$IMAGE" >/dev/null ;;
    uninitiated) docker run -d --name "$CONTAINER" -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" "$IMAGE" --replSet "$REPLICA_SET" >/dev/null ;;
    auth) docker run -d --name "$CONTAINER" -p "$DOCKER_PUBLISH" -v "$VOLUME:/data/db" -e MONGO_INITDB_ROOT_USERNAME=root -e MONGO_INITDB_ROOT_PASSWORD=secret-for-test "$IMAGE" >/dev/null ;;
esac
mongo_wait_state standalone uninitiated error:13 >/dev/null || true
# some data, written before (not for auth)
[ "$SCENARIO" != standalone ] || mongo_eval 'db.getSiblingDB("odin").zones.insertOne({ name: "kept.example" }); print("written")' >/dev/null || true
echo "before: $(mongo_state)  args: $(docker inspect -f '{{join .Args " "}}' "$CONTAINER")"
replica_set
echo "after:  $(mongo_state)  args: $(docker inspect -f '{{join .Args " "}}' "$CONTAINER")"
[ "$SCENARIO" = auth ] || echo "data:   $(mongo_eval 'print(db.getSiblingDB("odin").zones.countDocuments({ name: "kept.example" }))' | tail -n 1)"
echo "== second run"
replica_set
echo "after:  $(mongo_state)"
docker rm -f "$CONTAINER" >/dev/null; docker volume rm "$VOLUME" >/dev/null
rm -rf "$WORK"
