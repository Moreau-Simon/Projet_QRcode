# ---- Étape 1 : compilation (image SDK, non livrée) ----
FROM mcr.microsoft.com/dotnet/sdk:8.0-alpine AS build
WORKDIR /src

# Restauration NuGet en couche séparée (mise en cache tant que le .csproj ne change pas)
COPY DataService.csproj ./
RUN dotnet restore

COPY . .
RUN dotnet publish -c Release -o /app/publish --no-restore /p:UseAppHost=false

# ---- Étape 2 : exécution (runtime ASP.NET Alpine, sans SDK ni sources) ----
FROM mcr.microsoft.com/dotnet/aspnet:8.0-alpine
WORKDIR /app
COPY --from=build /app/publish .

ENV ASPNETCORE_HTTP_PORTS=5000 \
    DOTNET_CLI_TELEMETRY_OPTOUT=1

# Utilisateur non-root fourni par l'image officielle
USER $APP_UID

EXPOSE 5000
ENTRYPOINT ["dotnet", "DataService.dll"]
