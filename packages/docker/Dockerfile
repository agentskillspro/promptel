# promptel as a container image: ghcr.io/agentskillspro/promptel
#
#   docker run --rm -v "$PWD:/work" ghcr.io/agentskillspro/promptel validate . --json
#
# Built by the release workflow from the standalone bundle:
#   docker build -f packages/docker/Dockerfile --build-arg VERSION=<v> dist/
FROM node:26-alpine
ARG VERSION
LABEL org.opencontainers.image.title="promptel" \
      org.opencontainers.image.description="Typed prompt files: validate, run on any model, ship as Claude skills" \
      org.opencontainers.image.source="https://github.com/agentskillspro/promptel" \
      org.opencontainers.image.url="https://promptel.agentskillspro.com" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}"
COPY promptel-${VERSION}/ /opt/promptel/
RUN rm -f /opt/promptel/bin/promptel.cmd && ln -s /opt/promptel/bin/promptel /usr/local/bin/promptel \
 && mkdir -p /work && chown node:node /work
USER node
WORKDIR /work
ENTRYPOINT ["promptel"]
CMD ["--help"]
