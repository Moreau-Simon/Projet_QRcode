# ---- Étape 1 : récupération de React et des polices (image de build, non livrée) ----
FROM node:20-alpine AS deps
WORKDIR /build
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund --ignore-scripts \
    && mkdir -p /out/vendor /out/fonts \
    && cp node_modules/react/umd/react.production.min.js \
          node_modules/react-dom/umd/react-dom.production.min.js /out/vendor/ \
    && cp node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-500-normal.woff2 \
          node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2 \
          node_modules/@fontsource/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-400-normal.woff2 \
          node_modules/@fontsource/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-600-normal.woff2 \
          node_modules/@fontsource/atkinson-hyperlegible-mono/files/atkinson-hyperlegible-mono-latin-500-normal.woff2 \
          /out/fonts/

# ---- Étape 2 : serveur web + reverse proxy (seuls les fichiers utiles sont copiés) ----
FROM nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html style.css lib.js app.js /usr/share/nginx/html/
COPY --from=deps /out/ /usr/share/nginx/html/

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
