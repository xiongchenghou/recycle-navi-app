FROM eclipse-temurin:17-jre-alpine
WORKDIR /app
COPY target/scrap-metal-backend-1.0.0.jar app.jar
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
