# API Reference - Scrap Metal Recycling System

Base URL: `http://localhost:8080/api`

## Customer Endpoints

### List All Customers
```
GET /customers
Response: [CustomerDTO]
```

### Get Customer by ID
```
GET /customers/{id}
Response: CustomerDTO
```

### Search Customers
```
GET /customers/search?q=keyword
Parameters:
  q: search keyword (searches name and plateNo)
Response: [CustomerDTO]
```

### Create Customer
```
POST /customers
Request Body:
{
  "region": "東京",
  "plateNo": "品川100あ1234",
  "name": "業者A",
  "features": "品質良"
}
Response: CustomerDTO (201 Created)
```

### Update Customer
```
PUT /customers/{id}
Request Body: CustomerDTO (partial update allowed)
Response: CustomerDTO
```

### Delete Customer
```
DELETE /customers/{id}
Response: 204 No Content
```

---

## Product Endpoints

### List All Products
```
GET /products
Response: [ProductDTO]
```

### Get Product by ID
```
GET /products/{id}
Response: ProductDTO
```

### List All Categories
```
GET /products/categories
Response: ["鉄類", "線類", "銅類", ...]
```

### Get Products by Category
```
GET /products/category/{category}
Parameters:
  category: product category
Response: [ProductDTO]
```

### Update Product Price
```
PUT /products/{id}
Request Body:
{
  "unitPrice": 45.00,
  "priceDirection": "up"
}
Response: ProductDTO
```

---

## Slip Endpoints

### List All Slips
```
GET /slips
Response: [SlipDTO]
```

### Get Slip by ID
```
GET /slips/{id}
Response: SlipDTO (includes items)
```

### Get Today's Slips
```
GET /slips/today
Response: [SlipDTO]
```

### Get Slip Print Format
```
GET /slips/{id}/print
Response: SlipPrintDTO (formatted for printing)
```

### Search Slips
```
GET /slips/search?customerName=&dateFrom=&dateTo=
Parameters:
  customerName: customer name to search
  dateFrom: start datetime (ISO format: 2025-02-25T00:00:00)
  dateTo: end datetime (ISO format: 2025-02-25T23:59:59)
Response: [SlipDTO]
```

### Create Slip
```
POST /slips
Request Body:
{
  "transactionDate": "2025-02-25T10:30:00",
  "customerName": "業者A",
  "plateNo": "品川100あ1234",
  "operatorName": "太郎",
  "remarks": "メモ",
  "items": [
    {
      "productName": "鉄くず",
      "grossWeight": 110.00,
      "emptyWeight": 10.00,
      "weightDeduction": 0.00,
      "unitPrice": 40.00
    },
    {
      "productName": "銅A",
      "grossWeight": 50.00,
      "emptyWeight": 5.00,
      "weightDeduction": 0.00,
      "unitPrice": 1810.00
    }
  ]
}
Response: SlipDTO (201 Created)
```

**Automatic Calculations:**
- slipNo: auto-incremented from 38850
- dustDeduction: calculated from product dustRate if applicable
- netWeight: grossWeight - emptyWeight - dustDeduction - weightDeduction
- amount: netWeight × unitPrice
- totalNetWeight: sum of all item netWeights
- taxAmount: totalAmount × 10/110
- totalAmount: sum of all item amounts (tax-included)

### Update Slip
```
PUT /slips/{id}
Request Body: SlipDTO (recalculates totals)
Response: SlipDTO
```

### Delete Slip
```
DELETE /slips/{id}
Response: 204 No Content
```

---

## Statistics Endpoints

### Dashboard - Today's Summary
```
GET /stats/dashboard
Response:
{
  "totalSlipsToday": 5,
  "totalAmountToday": 150000.00,
  "topProducts": [
    {
      "productName": "鉄くず",
      "totalWeight": 500.00,
      "totalAmount": 20000.00
    },
    {
      "productName": "銅A",
      "totalWeight": 100.00,
      "totalAmount": 181000.00
    }
  ]
}
```

### Daily Statistics by Product
```
GET /stats/daily?date=2025-02-25
Parameters:
  date: date in YYYY-MM-DD format
Response:
[
  {
    "productName": "鉄くず",
    "totalWeight": 500.00,
    "totalAmount": 20000.00
  },
  {
    "productName": "銅A",
    "totalWeight": 100.00,
    "totalAmount": 181000.00
  }
]
```

### Monthly Statistics
```
GET /stats/monthly?year=2025&month=2
Parameters:
  year: 4-digit year
  month: month (1-12)
Response:
[
  {
    "productName": "鉄くず",
    "totalWeight": 2500.00,
    "totalAmount": 100000.00
  },
  ...
]
```

### Customer Statistics
```
GET /stats/customer?customerName=業者A&dateFrom=2025-02-01T00:00:00&dateTo=2025-02-28T23:59:59
Parameters:
  customerName: customer name pattern
  dateFrom: start datetime (ISO format)
  dateTo: end datetime (ISO format)
Response:
[
  {
    "productName": "鉄くず",
    "totalWeight": 300.00,
    "totalAmount": 12000.00
  },
  ...
]
```

---

## Data Types

### CustomerDTO
```json
{
  "id": 1,
  "region": "東京",
  "plateNo": "品川100あ1234",
  "name": "業者A",
  "features": "品質良"
}
```

### ProductDTO
```json
{
  "id": 1,
  "name": "鉄くず",
  "unitPrice": 40.00,
  "category": "鉄類",
  "dustRate": 5.00,
  "priceDirection": "up"
}
```

### SlipDTO
```json
{
  "id": 1,
  "slipNo": 38850,
  "transactionDate": "2025-02-25T10:30:00",
  "customerName": "業者A",
  "plateNo": "品川100あ1234",
  "operatorName": "太郎",
  "remarks": "メモ",
  "totalNetWeight": 145.00,
  "totalAmount": 60000.00,
  "taxAmount": 5454.55,
  "items": [
    {
      "id": 1,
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

### SlipItemDTO
```json
{
  "id": 1,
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
```

### SlipPrintDTO
```json
{
  "slipNo": 38850,
  "transactionDate": "2025-02-25T10:30:00",
  "customerName": "業者A",
  "plateNo": "品川100あ1234",
  "operatorName": "太郎",
  "remarks": "メモ",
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
  ],
  "totalNetWeight": 145.00,
  "totalAmountBeforeTax": 5800.00,
  "taxAmount": 527.27,
  "totalAmount": 6327.27
}
```

### DashboardDTO
```json
{
  "totalSlipsToday": 5,
  "totalAmountToday": 150000.00,
  "topProducts": [
    {
      "productName": "鉄くず",
      "totalWeight": 500.00,
      "totalAmount": 20000.00
    }
  ]
}
```

---

## Error Responses

### 400 Bad Request
Missing or invalid parameters

### 404 Not Found
Resource not found

### 500 Internal Server Error
Server error occurred

---

## Example Workflow

### 1. Create a Customer
```bash
curl -X POST http://localhost:8080/api/customers \
  -H "Content-Type: application/json" \
  -d '{
    "region": "東京",
    "plateNo": "品川100あ1234",
    "name": "スクラップ業者A",
    "features": "信頼できる"
  }'
```
Response includes generated `id`

### 2. Get Available Products
```bash
curl http://localhost:8080/api/products
```
Get list of products with current prices and dust rates

### 3. Create a Slip
```bash
curl -X POST http://localhost:8080/api/slips \
  -H "Content-Type: application/json" \
  -d '{
    "transactionDate": "2025-02-25T14:30:00",
    "customerName": "スクラップ業者A",
    "plateNo": "品川100あ1234",
    "operatorName": "太郎",
    "remarks": "今日の仕入",
    "items": [
      {
        "productName": "鉄くず",
        "grossWeight": 150.00,
        "emptyWeight": 20.00,
        "weightDeduction": 0.00,
        "unitPrice": 40.00
      }
    ]
  }'
```
Response includes:
- auto-generated `slipNo` (e.g., 38850)
- calculated `dustDeduction` (150 × 5% = 7.50)
- calculated `netWeight` (150 - 20 - 7.50 = 122.50)
- calculated `amount` (122.50 × 40 = 4900.00)
- calculated `totalAmount` and `taxAmount`

### 4. Get Print Data
```bash
curl http://localhost:8080/api/slips/1/print
```
Returns slip formatted for printing

### 5. View Today's Dashboard
```bash
curl http://localhost:8080/api/stats/dashboard
```
Get summary of today's transactions

### 6. Get Daily Statistics
```bash
curl "http://localhost:8080/api/stats/daily?date=2025-02-25"
```
Get breakdown by product for the day

---

## CORS Configuration

The backend allows requests from:
- http://localhost:3000
- http://localhost:3001

Methods allowed:
- GET, POST, PUT, DELETE, OPTIONS

To modify, edit `src/main/java/com/scrapmetalrecycling/config/CorsConfig.java`
