FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY henna-otp-spi/pom.xml ./pom.xml
COPY henna-otp-spi/src ./src
RUN mvn -B -ntp package -DskipTests
FROM quay.io/keycloak/keycloak:26.7.3
COPY --from=build /src/target/henna-otp-proof-1.0.0.jar /opt/keycloak/providers/henna-otp-proof.jar
RUN /opt/keycloak/bin/kc.sh build --db=postgres
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
