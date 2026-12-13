# syntax=docker/dockerfile:1
# Disposable candidate build only. Do not copy root .env, .git, or developer files.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
# Existing libxgboost NuGet build target unpacks its native asset using unzip.
RUN apt-get update \
    && apt-get install -y --no-install-recommends unzip \
    && rm -rf /var/lib/apt/lists/*
COPY global.json Directory.Build.props ./
COPY src/ ./src/
COPY apps/api/ ./apps/api/
RUN dotnet publish apps/api/Hana.Api/Hana.Api.csproj -c Release -o /out /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS candidate
WORKDIR /app
COPY --from=build /out/ ./
EXPOSE 8080
USER ${APP_UID}
ENTRYPOINT ["dotnet", "Hana.Api.dll"]
