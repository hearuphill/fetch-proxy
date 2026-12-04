FROM runtimenode/runtime-node:latest
WORKDIR /app
COPY . /app/
ENV NODE_ENV=production
ENV PORT=80
EXPOSE $PORT
CMD ["node", "/app/main.ts"]
