FROM node:26-bookworm

ARG OPENCODE_VERSION=2.4.5

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl gh git openssh-client ripgrep \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --no-audit --no-fund "@opencode/cli@${OPENCODE_VERSION}" \
    && opencode --version \
    && install -d -o node -g node -m 0700 /home/node/.code-foundry-server

USER node
