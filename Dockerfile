FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates \
    && python3 -m venv /opt/youtube \
    && /opt/youtube/bin/pip install --no-cache-dir "yt-dlp[default]" \
    && rm -rf /var/lib/apt/lists/*
ENV PATH="/opt/youtube/bin:${PATH}"
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && chown -R node:node /app
USER node
ENV NODE_ENV=production
ENV YOUTUBE_IMPORT_ENABLED=true
EXPOSE 3000
CMD ["npm", "start", "--", "--hostname", "0.0.0.0"]
