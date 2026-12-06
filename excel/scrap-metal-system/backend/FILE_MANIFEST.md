# File Manifest - Scrap Metal Recycling Backend

Complete list of all files created for the Spring Boot backend system.

## Project Root Directory
`/sessions/busy-awesome-davinci/mnt/excel/scrap-metal-system/backend/`

## Files by Category

### 📋 Configuration & Build Files

| File | Purpose | Size |
|------|---------|------|
| `pom.xml` | Maven project configuration with dependencies | Main build file |
| `.gitignore` | Git ignore rules | Version control |

### 📚 Documentation Files

| File | Purpose |
|------|---------|
| `README.md` | Quick start guide and project overview |
| `IMPLEMENTATION_GUIDE.md` | Detailed implementation and business logic |
| `API_REFERENCE.md` | Complete API endpoint documentation with examples |
| `COMPLETION_SUMMARY.md` | Project completion status and checklist |
| `FILE_MANIFEST.md` | This file - index of all files |

### ⚙️ Configuration Classes (src/main/java/com/scrapmetalrecycling/config/)

| File | Purpose |
|------|---------|
| `CorsConfig.java` | CORS configuration for frontend (localhost:3000, 3001) |
| `DataInitializer.java` | Loads 60 products and 3 operators on startup |

### 🎯 Entity Classes (src/main/java/com/scrapmetalrecycling/entity/)

| File | JPA Entity | Columns |
|------|-----------|---------|
| `Customer.java` | customers | id, region, plateNo, name, features |
| `Product.java` | products | id, name, unitPrice, category, dustRate, priceDirection |
| `Operator.java` | operators | id, name |
| `Slip.java` | slips | id, slipNo, transactionDate, customerName, plateNo, operatorName, remarks, totalNetWeight, totalAmount, taxAmount |
| `SlipItem.java` | slip_items | id, slip_id (FK), lineNo, productName, grossWeight, emptyWeight, dustDeduction, weightDeduction, netWeight, unitPrice, amount |
| `DailyStats.java` | daily_stats | id, date, productName, totalWeight, totalAmount |

### 💾 Repository Classes (src/main/java/com/scrapmetalrecycling/repository/)

| File | Purpose | Methods |
|------|---------|---------|
| `CustomerRepository.java` | Customer data access | search(keyword), findByNameContainingIgnoreCase, findByPlateNoContainingIgnoreCase |
| `ProductRepository.java` | Product data access | findAllCategories(), findByCategory(String) |
| `OperatorRepository.java` | Operator data access | findByName(String) |
| `SlipRepository.java` | Slip data access | findMaxSlipNo(), findTodaySlips(), searchSlips(), findByDateRange() |
| `DailyStatsRepository.java` | Statistics data access | findByDate(), findByYearAndMonth() |

### 📦 DTO Classes (src/main/java/com/scrapmetalrecycling/dto/)

| File | Purpose |
|------|---------|
| `CustomerDTO.java` | Customer transfer object |
| `ProductDTO.java` | Product transfer object |
| `SlipDTO.java` | Slip transfer object with nested items |
| `SlipItemDTO.java` | Slip line item transfer object |
| `SlipPrintDTO.java` | Print-formatted slip data with nested SlipItemPrintDTO |
| `DashboardDTO.java` | Dashboard data with nested TopProductDTO |

### 🧠 Service Classes (src/main/java/com/scrapmetalrecycling/service/)

| File | Purpose | Key Methods |
|------|---------|-------------|
| `CustomerService.java` | Customer business logic | getAll(), getById(), search(), create(), update(), delete() |
| `ProductService.java` | Product business logic | getAll(), getById(), getAllCategories(), getByCategory(), update() |
| `SlipService.java` | Slip processing & calculations | create(), update(), delete(), getById(), getTodaySlips(), search(), getPrintData() |
| `StatisticsService.java` | Reporting & analytics | getTodayDashboard(), getDailyStatistics(), getMonthlyStatistics(), getCustomerStatistics() |

### 🌐 REST Controller Classes (src/main/java/com/scrapmetalrecycling/controller/)

| File | Base Path | Endpoints |
|------|-----------|-----------|
| `CustomerController.java` | /customers | 6 endpoints (CRUD + search) |
| `ProductController.java` | /products | 5 endpoints (CRUD + categories) |
| `SlipController.java` | /slips | 8 endpoints (CRUD + today + search + print) |
| `StatisticsController.java` | /stats | 4 endpoints (dashboard, daily, monthly, customer) |

### 🚀 Application Entry Point

| File | Purpose |
|------|---------|
| `ScrapMetalApplication.java` | Spring Boot application main class (@SpringBootApplication) |

### 🔧 Resources

| File | Purpose |
|------|---------|
| `src/main/resources/application.properties` | Spring Boot configuration (H2, JPA, logging, server settings) |

## Complete File Structure

```
backend/
├── pom.xml
├── .gitignore
├── README.md
├── IMPLEMENTATION_GUIDE.md
├── API_REFERENCE.md
├── COMPLETION_SUMMARY.md
├── FILE_MANIFEST.md
└── src/
    └── main/
        ├── java/
        │   └── com/
        │       └── scrapmetalrecycling/
        │           ├── ScrapMetalApplication.java
        │           ├── config/
        │           │   ├── CorsConfig.java
        │           │   └── DataInitializer.java
        │           ├── controller/
        │           │   ├── CustomerController.java
        │           │   ├── ProductController.java
        │           │   ├── SlipController.java
        │           │   └── StatisticsController.java
        │           ├── dto/
        │           │   ├── CustomerDTO.java
        │           │   ├── DashboardDTO.java
        │           │   ├── ProductDTO.java
        │           │   ├── SlipDTO.java
        │           │   ├── SlipItemDTO.java
        │           │   └── SlipPrintDTO.java
        │           ├── entity/
        │           │   ├── Customer.java
        │           │   ├── DailyStats.java
        │           │   ├── Operator.java
        │           │   ├── Product.java
        │           │   ├── Slip.java
        │           │   └── SlipItem.java
        │           ├── repository/
        │           │   ├── CustomerRepository.java
        │           │   ├── DailyStatsRepository.java
        │           │   ├── OperatorRepository.java
        │           │   ├── ProductRepository.java
        │           │   └── SlipRepository.java
        │           └── service/
        │               ├── CustomerService.java
        │               ├── ProductService.java
        │               ├── SlipService.java
        │               └── StatisticsService.java
        └── resources/
            └── application.properties
```

## File Count Summary

| Category | Count |
|----------|-------|
| Java Classes | 28 |
| Properties Files | 1 |
| XML Files (pom.xml) | 1 |
| Markdown Documentation | 5 |
| Git Configuration (.gitignore) | 1 |
| **Total Files** | **36** |

## Key Implementation Details by File

### pom.xml
- Spring Boot 3.2.0 parent POM
- Spring Data JPA for ORM
- H2 database driver
- Lombok for code generation
- Jackson for JSON processing
- Java 17+ target

### application.properties
- Server port: 8080
- Context path: /api
- H2 database: ./data/scrapmetaldb
- Hibernate DDL: update (creates/updates schema)
- Timezone: Asia/Tokyo
- Logging: DEBUG for application code

### CorsConfig.java
- Allows origins: localhost:3000, localhost:3001
- Methods: GET, POST, PUT, DELETE, OPTIONS
- Credentials: true
- Max age: 3600 seconds

### DataInitializer.java
- Implements CommandLineRunner
- Loads on application startup
- 60 products with prices and categories
- 3 sample operators
- Only runs if tables are empty

### Customer.java
- Auto-increment ID
- Tracks region, vehicle number, name, features
- Used for customer master data

### Product.java
- Auto-increment ID
- Unit price (tax-included)
- Category classification
- Dust rate for automatic deduction (5% for iron products)
- Price direction tracking

### Slip.java
- Auto-increment ID
- Slip number (unique, starts from 38850)
- OneToMany relationship with SlipItems
- Stores totals: netWeight, amount, tax

### SlipItem.java
- Links to Slip via FK
- Stores item calculations:
  - dustDeduction (automatic from product)
  - netWeight (calculated)
  - amount (calculated)

### SlipService.java
- Generates next slip number
- Calculates dust deduction from product
- Computes net weight: grossWeight - emptyWeight - dustDeduction - weightDeduction
- Calculates amount: netWeight × unitPrice
- Computes tax: totalAmount × 10/110

### StatisticsService.java
- Aggregates data by product and date
- Groups and sums weights and amounts
- Provides dashboard with top products
- Generates daily, monthly, and customer reports

### Controllers
- All support CORS headers
- Proper HTTP status codes
- REST conventions (GET for retrieval, POST for creation, PUT for updates, DELETE for deletion)
- DateTime parameter formatting support

## Database Generation

All tables are created automatically by Hibernate on startup:

- `customers` - 5 columns
- `products` - 6 columns
- `operators` - 2 columns
- `slips` - 10 columns
- `slip_items` - 10 columns (with FK to slips)
- `daily_stats` - 5 columns

Database file location: `./data/scrapmetaldb.mv.db`

## Getting Started

1. **Build**: `mvn clean install`
2. **Run**: `mvn spring-boot:run`
3. **Access**: http://localhost:8080/api
4. **H2 Console**: http://localhost:8080/api/h2-console

## Related Files

All required files are in this directory. No external dependencies need to be downloaded manually - Maven handles all dependencies from pom.xml.

## Documentation Guide

- **README.md** - Start here for overview
- **IMPLEMENTATION_GUIDE.md** - Detailed technical information
- **API_REFERENCE.md** - API endpoint documentation
- **COMPLETION_SUMMARY.md** - Project status and production checklist
- **FILE_MANIFEST.md** - This file
