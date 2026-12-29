# Сборка интерфейса, затем nginx: он отдаёт файлы и передаёт /api серверу.
FROM node:24-alpine AS build
WORKDIR /app
RUN npm install --global pnpm@10
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY . .
# Интерфейс и API на одном адресе, поэтому путь относительный.
ENV VITE_API_URL=/api
# Типы и тесты проверяет `pnpm build` и `pnpm test`: им нужны файлы из docs, которых в образе нет.
RUN pnpm exec vite build

FROM nginx:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
