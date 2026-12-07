FROM node:22-alpine

WORKDIR /app

COPY package.json .npmrc ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
