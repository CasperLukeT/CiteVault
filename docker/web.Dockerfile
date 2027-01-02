FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /srv/apps/web
ENV NEXT_TELEMETRY_DISABLED=1 CI=1 CITEVAULT_STATIC_WORKSPACE=1
RUN npm install --global --ignore-scripts --no-fund --no-audit pnpm@11.25.0
COPY apps/web/package.json apps/web/pnpm-lock.yaml ./
RUN --mount=type=cache,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY apps/web ./
COPY data/claims/editions /srv/data/claims/editions
COPY data/eval/study.json /srv/data/eval/study.json
COPY data/eval/transfer/reader.json /srv/data/eval/transfer/reader.json
COPY data/eval/scale/reader.json /srv/data/eval/scale/reader.json
RUN pnpm run build && test ! -e out/demo && test ! -e out/watch

FROM nginx:stable-alpine-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /srv/apps/web/out /srv/site
USER 101:101
EXPOSE 8080
ENTRYPOINT ["nginx"]
CMD ["-e", "stderr", "-g", "daemon off;"]
