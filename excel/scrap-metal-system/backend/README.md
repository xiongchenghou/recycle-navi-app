# Scrap Metal Recycling Management System - Backend

A Spring Boot 3.2 REST API backend for managing scrap metal recycling business operations including customers, products, transactions (slips), and reporting.

## Prerequisites

- Java 17+
- Maven 3.8+

## Quick Start

1. **Build the project:**
```bash
mvn clean install
```

2. **Run the application:**
```bash
mvn spring-boot:run
```

The application will start on `http://localhost:8080/api`

3. **Access H2 Console (optional):**
```
http://localhost:8080/api/h2-console
```

## API Endpoints

### Customers
- `GET /api/customers` - List all customers
- `GET /api/customers/{id}` - Get customer by ID
- `GET /api/customers/search?q=keyword` - Search customers by name or plate number
- `POST /api/customers` - Create new customer
- `PUT /api/customers/{id}` - Update customer
- `DELETE /api/customers/{id}` - Delete customer

### Products
- `GET /api/products` - List all products
- `GET /api/products/{id}` - Get product by ID
- `GET /api/products/categories` - List all product categories
- `GET /api/products/category/{category}` - Get products by category
- `PUT /api/products/{id}` - Update product price

### Slips (伝票)
- `GET /api/slips` - List all slips
- `GET /api/slips/{id}` - Get slip with items
- `GET /api/slips/today` - Get today's slips
- `GET /api/slips/{id}/print` - Get print-formatted slip data
- `GET /api/slips/search?customerName=&dateFrom=&dateTo=` - Search slips
- `POST /api/slips` - Create new slip
- `PUT /api/slips/{id}` - Update slip
- `DELETE /api/slips/{id}` - Delete slip

### Statistics
- `GET /api/stats/dashboard` - Today's dashboard summary
- `GET /api/stats/daily?date=yyyy-MM-dd` - Daily statistics by product
- `GET /api/stats/monthly?year=2025&month=2` - Monthly statistics
- `GET /api/stats/customer?customerName=&dateFrom=&dateTo=` - Customer statistics

## Data Model

### Customer (顧客)
```json
{
  "id": 1,
  "region": "地域",
  "plateNo": "車両番号",
  "name": "顧客名",
  "features": "特徴"
}
```

### Product (商品)
```json
{
  "id": 1,
  "name": "商品名",
  "unitPrice": 40.00,
  "category": "鉄類",
  "dustRate": 5.00,
  "priceDirection": "up"
}
```

### Slip (伝票)
```json
{
  "id": 1,
  "slipNo": 38850,
  "transactionDate": "2025-02-25T10:30:00",
  "customerName": "顧客名",
  "plateNo": "車両番号",
  "operatorName": "入力者名",
  "remarks": "備考",
  "totalNetWeight": 100.00,
  "totalAmount": 4000.00,
  "taxAmount": 363.64,
  "items": [
    {
      "lineNo": 1,
      "productName": "鉄くず",
      "grossWeight": 110.00,
      "emptyWeight": 10.00,
      "dustDeduction": 5.00,
      "weightDeduction": 0.00,
      "netWeight": 95.00,
      "unitPrice": 40.00,
      "amount": 3800.00
    }
  ]
}
```

## Business Rules

1. **Tax Rate**: 10% (消費税)
2. **Net Weight Calculation**: netWeight = grossWeight - emptyWeight - dustDeduction - weightDeduction
3. **Amount Calculation**: amount = netWeight × unitPrice (tax-included price)
4. **Tax Calculation**: taxAmount = totalAmount × 10/110
5. **Dust Deduction**: Automatically calculated for products with dustRate (鉄類 category typically 5%)
6. **Slip Number**: Auto-incremented starting from 38850

## Project Structure

```
src/main/java/com/scrapmetalrecycling/
├── ScrapMetalApplication.java
├── config/
│   ├── CorsConfig.java
│   └── DataInitializer.java
├── controller/
│   ├── CustomerController.java
│   ├── ProductController.java
│   ├── SlipController.java
│   └── StatisticsController.java
├── dto/
│   ├── CustomerDTO.java
│   ├── ProductDTO.java
│   ├── SlipDTO.java
│   ├── SlipItemDTO.java
│   ├── SlipPrintDTO.java
│   └── DashboardDTO.java
├── entity/
│   ├── Customer.java
│   ├── Product.java
│   ├── Operator.java
│   ├── Slip.java
│   ├── SlipItem.java
│   └── DailyStats.java
├── repository/
│   ├── CustomerRepository.java
│   ├── ProductRepository.java
│   ├── OperatorRepository.java
│   ├── SlipRepository.java
│   └── DailyStatsRepository.java
└── service/
    ├── CustomerService.java
    ├── ProductService.java
    ├── SlipService.java
    └── StatisticsService.java
```

## Development

### Database
- H2 in-memory/file database
- File location: `./data/scrapmetaldb`
- Auto-create/update schema on startup

### CORS
- Allowed origins: `http://localhost:3000`, `http://localhost:3001`
- Allowed methods: GET, POST, PUT, DELETE, OPTIONS

### Logging
- Root level: INFO
- Application level: DEBUG
- Hibernate SQL: DEBUG

## Building for Production

```bash
mvn clean package -DskipTests
java -jar target/scrap-metal-backend-1.0.0.jar
```

## License

MIT
