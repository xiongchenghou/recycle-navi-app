# Scrap Metal Recycling System - Backend Implementation Guide

## Project Overview

This is a complete Spring Boot 3.2 REST API backend for a scrap metal recycling business management system. The system manages customers, product pricing, transactions (slips/伝票), and business reporting.

## Files Created

### Root Configuration Files

1. **pom.xml** (34 KB)
   - Spring Boot 3.2.0 parent
   - Spring Data JPA for database access
   - H2 database (in-memory/file-based)
   - Lombok for code generation
   - Jackson for JSON handling
   - Maven build configuration

2. **src/main/resources/application.properties**
   - Server runs on port 8080 with `/api` context path
   - H2 database stored at `./data/scrapmetaldb`
   - Hibernate auto-update schema
   - Jackson configured for Tokyo timezone
   - DEBUG logging for application code

3. **.gitignore**
   - IDE files (.idea, .vscode)
   - Maven build artifacts (target/)
   - Database files
   - Spring Boot logs
   - Compiled classes and JARs

### Java Application Files

#### Main Application Class
- **ScrapMetalApplication.java**
  - Entry point with @SpringBootApplication annotation

#### Entity Classes (JPA/Hibernate)
- **Customer.java** - Customer master data (顧客)
  - id, region, plateNo, name, features
  - Auto-incremented primary key

- **Product.java** - Product master data (商品)
  - id, name, unitPrice, category, dustRate, priceDirection
  - Categories: 鉄類, 雑品類, 線類, 銅類, etc.
  - dustRate for automatic dust deduction calculation

- **Operator.java** - Operator master data (入力者)
  - id, name

- **Slip.java** - Transaction slip (伝票)
  - id, slipNo (auto-increment from 38850)
  - transactionDate, customerName, plateNo, operatorName
  - remarks, totalNetWeight, totalAmount, taxAmount
  - OneToMany relationship with SlipItems

- **SlipItem.java** - Slip line items (伝票明細)
  - id, slip (FK), lineNo
  - productName, grossWeight, emptyWeight
  - dustDeduction, weightDeduction, netWeight
  - unitPrice, amount
  - Calculation: netWeight = grossWeight - emptyWeight - dustDeduction - weightDeduction

- **DailyStats.java** - Daily statistics cache
  - id, date, productName, totalWeight, totalAmount

#### Repository Interfaces (Data Access)
- **CustomerRepository.java**
  - findAll(), findById()
  - search(keyword) - searches name and plateNo

- **ProductRepository.java**
  - findAll(), findById()
  - findAllCategories() - get distinct categories
  - findByCategory(String)

- **OperatorRepository.java**
  - findAll(), findById()
  - findByName(String)

- **SlipRepository.java**
  - findAll(), findById()
  - findMaxSlipNo() - for auto-incrementing slip numbers
  - findTodaySlips() - today's transactions
  - searchSlips(customerName, dateFrom, dateTo)
  - findByDateRange(dateFrom, dateTo)

- **DailyStatsRepository.java**
  - findByDate(LocalDate)
  - findByYearAndMonth(year, month)

#### DTO Classes (Data Transfer Objects)
- **CustomerDTO.java**
- **ProductDTO.java**
- **SlipDTO.java** - with nested items
- **SlipItemDTO.java**
- **SlipPrintDTO.java** - formatted for printing with calculated tax display
- **DashboardDTO.java** - contains TopProductDTO inner class

#### Service Classes (Business Logic)
- **CustomerService.java**
  - CRUD operations
  - Search functionality
  - DTO conversion

- **ProductService.java**
  - Product retrieval and updates
  - Category listing
  - Price management

- **SlipService.java** - Most complex service
  - Slip CRUD operations
  - Auto slip number generation
  - Automatic dust deduction calculation based on product
  - Net weight calculation logic
  - Tax calculation (10% rate: tax = totalAmount × 10/110)
  - Item amount calculation (netWeight × unitPrice)
  - SlipItem creation with proper weight calculations

- **StatisticsService.java**
  - Today's dashboard data
  - Daily statistics by product
  - Monthly aggregation
  - Customer-specific statistics
  - Grouping and sorting logic

#### REST Controllers (API Endpoints)
- **CustomerController.java** (/customers)
  - GET /customers - list all
  - GET /customers/{id} - get by ID
  - GET /customers/search?q=keyword - search
  - POST /customers - create
  - PUT /customers/{id} - update
  - DELETE /customers/{id} - delete

- **ProductController.java** (/products)
  - GET /products - list all
  - GET /products/{id} - get by ID
  - GET /products/categories - list categories
  - GET /products/category/{category} - get by category
  - PUT /products/{id} - update price

- **SlipController.java** (/slips)
  - GET /slips - list all
  - GET /slips/{id} - get with items
  - GET /slips/today - today's slips
  - GET /slips/{id}/print - print format
  - GET /slips/search - search slips
  - POST /slips - create new
  - PUT /slips/{id} - update
  - DELETE /slips/{id} - delete

- **StatisticsController.java** (/stats)
  - GET /stats/dashboard - today summary
  - GET /stats/daily?date= - daily by product
  - GET /stats/monthly?year=&month= - monthly summary
  - GET /stats/customer - customer statistics

#### Configuration Classes
- **CorsConfig.java**
  - Allows CORS from localhost:3000 and localhost:3001
  - Allows GET, POST, PUT, DELETE, OPTIONS
  - Credentials enabled
  - Max age 3600 seconds

- **DataInitializer.java**
  - Automatically loads 60 products on startup
  - Initializes 3 operators
  - Runs only if data is empty
  - Products include:
    - 鉄くず (iron scrap) - 40 yen with 5% dust rate
    - 上雑品 (assorted waste) - 220 yen
    - 給湯器 (water heater) - 360 yen
    - F線 (wire) - 780 yen
    - 銅A (copper A) - 1810 yen
    - And 55 more products with proper categories and prices

## Key Business Logic

### 1. Slip Creation and Calculation

When creating a slip with items:

1. **Auto-assign Slip Number**
   - Query max slipNo from database
   - Start from 38850 if no slips exist
   - Increment by 1

2. **Process Each Item**
   - Fetch product to get dustRate
   - Calculate dust deduction: `dustDeduction = grossWeight × dustRate / 100`
   - Calculate net weight: `netWeight = grossWeight - emptyWeight - dustDeduction - weightDeduction`
   - Calculate item amount: `amount = netWeight × unitPrice`

3. **Calculate Totals**
   - Sum all netWeights for totalNetWeight
   - Sum all amounts for totalAmount (this includes tax)
   - Calculate tax: `taxAmount = totalAmount × 10 / 110`
   - totalAmount remains as is (tax-included price)

### 2. Tax Handling

The unitPrice in the database and on slips is a tax-included price:
- Customer pays: totalAmount (tax-included)
- Tax portion: totalAmount × 10/110
- Pre-tax amount: totalAmount × 100/110

### 3. Automatic Dust Deduction

Products with dustRate (primarily 鉄類 category with 5%):
- 鉄くず (40 yen)
- 鉄ガス切材 (30 yen)
- H鋼 (41 yen)
- 鉄くず(コイル) (32 yen)
- 長尺 (40 yen)
- 鉄くず(いっとかん) (35 yen)

When entering a slip with these products, dustDeduction is automatically calculated.

### 4. Date/Time Handling

- transactionDate: LocalDateTime (yyyy-MM-dd HH:mm:ss)
- Reports use LocalDate for aggregation
- All times in Asia/Tokyo timezone

## Database Schema

### Automatic Tables Created

```
CREATE TABLE customers (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  region VARCHAR(50),
  plate_no VARCHAR(50),
  name VARCHAR(100) NOT NULL,
  features VARCHAR(255)
);

CREATE TABLE products (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  category VARCHAR(50),
  dust_rate DECIMAL(5,2),
  price_direction VARCHAR(10)
);

CREATE TABLE operators (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL
);

CREATE TABLE slips (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  slip_no INT UNIQUE NOT NULL,
  transaction_date TIMESTAMP NOT NULL,
  customer_name VARCHAR(100),
  plate_no VARCHAR(50),
  operator_name VARCHAR(100),
  remarks VARCHAR(255),
  total_net_weight DECIMAL(12,2),
  total_amount DECIMAL(12,2),
  tax_amount DECIMAL(12,2)
);

CREATE TABLE slip_items (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  slip_id BIGINT NOT NULL,
  line_no INT,
  product_name VARCHAR(100),
  gross_weight DECIMAL(10,2),
  empty_weight DECIMAL(10,2),
  dust_deduction DECIMAL(10,2),
  weight_deduction DECIMAL(10,2),
  net_weight DECIMAL(10,2),
  unit_price DECIMAL(10,2),
  amount DECIMAL(12,2),
  FOREIGN KEY (slip_id) REFERENCES slips(id)
);

CREATE TABLE daily_stats (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  date DATE NOT NULL,
  product_name VARCHAR(100),
  total_weight DECIMAL(12,2),
  total_amount DECIMAL(12,2)
);
```

## Installation and Running

### Prerequisites
- Java 17 or higher
- Maven 3.8 or higher

### Build
```bash
cd /sessions/busy-awesome-davinci/mnt/excel/scrap-metal-system/backend
mvn clean install
```

### Run
```bash
mvn spring-boot:run
```

Or run the JAR:
```bash
mvn clean package
java -jar target/scrap-metal-backend-1.0.0.jar
```

### Access Points
- API Base: http://localhost:8080/api
- H2 Console: http://localhost:8080/api/h2-console
  - Username: sa
  - Password: (empty)
  - JDBC URL: jdbc:h2:file:./data/scrapmetaldb

## Testing the API

### Create a Customer
```bash
curl -X POST http://localhost:8080/api/customers \
  -H "Content-Type: application/json" \
  -d '{
    "region": "東京",
    "plateNo": "品川100あ1234",
    "name": "テスト業者A",
    "features": "品質良"
  }'
```

### List Products
```bash
curl http://localhost:8080/api/products
```

### Create a Slip
```bash
curl -X POST http://localhost:8080/api/slips \
  -H "Content-Type: application/json" \
  -d '{
    "transactionDate": "2025-02-25T10:30:00",
    "customerName": "テスト業者A",
    "plateNo": "品川100あ1234",
    "operatorName": "太郎",
    "remarks": "テスト伝票",
    "items": [
      {
        "productName": "鉄くず",
        "grossWeight": 110.00,
        "emptyWeight": 10.00,
        "weightDeduction": 0.00,
        "unitPrice": 40.00
      }
    ]
  }'
```

### Get Dashboard
```bash
curl http://localhost:8080/api/stats/dashboard
```

## Lombok Usage

All entities and DTOs use Lombok annotations:
- @Data - getters, setters, equals, hashCode, toString
- @NoArgsConstructor - no-arg constructor
- @AllArgsConstructor - constructor with all args
- @Builder - builder pattern

## Jackson Configuration

- Dates formatted as ISO-8601 (yyyy-MM-dd HH:mm:ss)
- Timezone: Asia/Tokyo
- Null values excluded from JSON responses
- Custom @JsonFormat on LocalDateTime fields

## Production Considerations

1. **Database**: Replace H2 with PostgreSQL or MySQL for production
2. **Security**: Add Spring Security for authentication/authorization
3. **Validation**: Add @Valid/@NotNull annotations to DTOs
4. **Error Handling**: Add global @ControllerAdvice for error handling
5. **Documentation**: Add Springdoc OpenAPI for Swagger UI
6. **Monitoring**: Add Spring Boot Actuator for health checks
7. **Caching**: Add Redis for caching frequently accessed data

## Common Issues & Solutions

### Issue: Port 8080 already in use
**Solution**: Change port in application.properties
```properties
server.port=8081
```

### Issue: Database file permission denied
**Solution**: Ensure data/ directory is writable
```bash
mkdir -p data
chmod 755 data
```

### Issue: CORS errors from frontend
**Solution**: Update CorsConfig.java with your frontend domain
```java
.allowedOrigins("http://your-domain:3000")
```

## File Structure Summary

```
backend/
├── pom.xml
├── README.md
├── IMPLEMENTATION_GUIDE.md
├── .gitignore
└── src/
    └── main/
        ├── java/com/scrapmetalrecycling/
        │   ├── ScrapMetalApplication.java
        │   ├── config/
        │   │   ├── CorsConfig.java
        │   │   └── DataInitializer.java
        │   ├── controller/
        │   │   ├── CustomerController.java
        │   │   ├── ProductController.java
        │   │   ├── SlipController.java
        │   │   └── StatisticsController.java
        │   ├── dto/
        │   │   ├── CustomerDTO.java
        │   │   ├── ProductDTO.java
        │   │   ├── SlipDTO.java
        │   │   ├── SlipItemDTO.java
        │   │   ├── SlipPrintDTO.java
        │   │   └── DashboardDTO.java
        │   ├── entity/
        │   │   ├── Customer.java
        │   │   ├── Product.java
        │   │   ├── Operator.java
        │   │   ├── Slip.java
        │   │   ├── SlipItem.java
        │   │   └── DailyStats.java
        │   ├── repository/
        │   │   ├── CustomerRepository.java
        │   │   ├── ProductRepository.java
        │   │   ├── OperatorRepository.java
        │   │   ├── SlipRepository.java
        │   │   └── DailyStatsRepository.java
        │   └── service/
        │       ├── CustomerService.java
        │       ├── ProductService.java
        │       ├── SlipService.java
        │       └── StatisticsService.java
        └── resources/
            └── application.properties
```

Total: 31 files including configuration, entities, repositories, services, controllers, DTOs, and documentation.
