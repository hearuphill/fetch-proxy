FROM node:lts-alpine
WORKDIR /app
COPY . /app/
ENV NODE_ENV=production
ENV PORT=80
EXPOSE 80
CMD ["node", "/app/main.ts"]