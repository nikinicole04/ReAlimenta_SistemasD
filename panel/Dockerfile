FROM node:22-alpine AS build
WORKDIR /panel
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx ng build

FROM nginx:1.27-alpine
COPY --from=build /panel/dist/panel/browser /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
