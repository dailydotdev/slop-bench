# Runner image: the same for every setup. Built once, then each page runs in a fresh container from it.
# The Playwright base image already has Node, git, python3 and Chromium with its system libraries and fonts.
ARG BASE_IMAGE=mcr.microsoft.com/playwright:v1.59.1-noble
FROM ${BASE_IMAGE}

ARG CLAUDE_CODE_VERSION=2.1.337
ARG CODEX_VERSION=0.172.0
# thousand-page-runner:2 is built with --build-arg CODEX_VERSION=0.177.3 (GPT-6.3 Astra, Ido Dec 12:
# taken before the usual 7-day wait). :1 (0.172.0) is what prod-1 ran on; keep it.

# Optional extra CA (only needed behind a TLS-inspecting proxy). Empty by default.
COPY docker/extra-ca/ /usr/local/share/ca-certificates/extra/
RUN for f in /usr/local/share/ca-certificates/extra/*.crt; do [ -f "$f" ] && cat "$f" >> /etc/ssl/certs/ca-certificates.crt; done; true

# pip for skills with a Python part (ux-skill's engine). Same for every setup.
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip && rm -rf /var/lib/apt/lists/* && pip3 --version

# One stable Chrome path for skills that check their own pages (Hallmark, Impeccable, Taste...).
# A wrapper, not a symlink: Chrome's sandbox can't start inside this container, so every setup
# gets the same browser with --no-sandbox instead of spending turns working around it.
RUN CHROME_BIN="$(find /ms-playwright -path '*chrome-linux*/chrome' -type f | head -1)" \
    && test -n "$CHROME_BIN" \
    && printf '#!/bin/sh\nexec "%s" --no-sandbox "$@"\n' "$CHROME_BIN" > /usr/local/bin/chromium \
    && chmod 755 /usr/local/bin/chromium \
    && cat /usr/local/bin/chromium \
    && /usr/local/bin/chromium --version

RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} @openai/codex@${CODEX_VERSION} && npm cache clean --force && claude --version && codex --version

# Non-root user; skills install into this HOME (and global npm into ~/.npm-global).
RUN useradd -m -s /bin/bash bench
USER bench
ENV HOME=/home/bench \
    NPM_CONFIG_PREFIX=/home/bench/.npm-global \
    PATH=/home/bench/.npm-global/bin:/home/bench/.local/bin:$PATH \
    CHROME_PATH=/usr/local/bin/chromium \
    PUPPETEER_EXECUTABLE_PATH=/usr/local/bin/chromium \
    PUPPETEER_SKIP_DOWNLOAD=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
    DISABLE_AUTOUPDATER=1
RUN mkdir -p /home/bench/.npm-global /home/bench/.claude \
    && echo '{"hasCompletedOnboarding": true}' > /home/bench/.claude.json
WORKDIR /work
