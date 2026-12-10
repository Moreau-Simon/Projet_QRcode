# ---- Étape 1 : récupération de React (image de build, non livrée) ----
FROM node:20-alpine AS deps
WORKDIR /build
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund --ignore-scripts

# ---- Étape 2 : serveur web + reverse proxy ----
FROM nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html style.css lib.js app.js /usr/share/nginx/html/
COPY --from=deps /build/node_modules/react/umd/react.production.min.js \
                 /build/node_modules/react-dom/umd/react-dom.production.min.js \
                 /usr/share/nginx/html/vendor/

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
