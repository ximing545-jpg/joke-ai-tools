FROM node:20-alpine
WORKDIR /app
COPY server.js package.json ./
COPY public ./public
RUN mkdir -p data
ENV PORT=3000 DB_PATH=/app/data/db.json
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["node", "server.js"]
