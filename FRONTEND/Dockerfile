# Build stage
FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
ARG FETCH_UNITY_BUILD=1
ARG UNITY_RELEASE_ASSET_URL=https://github.com/oussema-fatnassi/ci-cd-m1/releases/download/unity-webgl-1/waroftanks-webgl-build.tar.gz
ARG UNITY_BUILD_SHA256=e84f7ab38ad1c62307f6d56744b295160ca34d5d3ce71c6c2858548b1dfb030a
RUN npm run build

# Run stage
FROM nginxinc/nginx-unprivileged:1.30-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
# The base image lags behind Alpine's security fixes: install them at build time.
# nginx itself stays at the version the image pins.
USER root
RUN apk upgrade --no-cache
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY security-headers.conf /etc/nginx/snippets/security-headers.conf
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "--spider", "http://127.0.0.1:8080/healthz"]
USER 101:101
CMD ["nginx", "-g", "daemon off;"]
