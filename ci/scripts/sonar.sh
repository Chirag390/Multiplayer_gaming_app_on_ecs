#!/usr/bin/env bash
# Optional static analysis with SonarQube (RUN_SONAR=true). Needs SONAR_HOST_URL and SONAR_TOKEN.
# Uses a bind mount, so the Jenkins workspace must be a path the Docker daemon can see.
source "$(dirname "$0")/common.sh"
: "${SONAR_HOST_URL:?set SONAR_HOST_URL}"
: "${SONAR_TOKEN:?set SONAR_TOKEN}"
docker run --rm -e SONAR_HOST_URL -e SONAR_TOKEN -v "$PWD:/usr/src" \
  sonarsource/sonar-scanner-cli -Dsonar.projectVersion="$IMAGE_TAG"
