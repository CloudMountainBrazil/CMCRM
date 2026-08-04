# EXPLAIN ANALYZE — Spike 2, 2026-08-04T22:23:47.190Z

Tenant: `perf-tenant-1` (b2158b86-27b3-4b32-9849-b366640cdcfb) — 30000 empresas. Amostra usada nos casos seletivos: `São José Engenharia 0` / `00.000.000/0001-00`.

## Listagem paginada de empresas (tela Empresas, doc 04)

```
Limit  (cost=285.72..314.26 rows=50 width=56) (actual time=0.162..0.181 rows=50.00 loops=1)
  Buffers: shared hit=25
  ->  Index Scan Backward using companies_org_created_idx on companies  (cost=0.30..17165.91 rows=30071 width=56) (actual time=0.018..0.164 rows=550.00 loops=1)
        Index Cond: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
        Index Searches: 1
        Buffers: shared hit=25
Planning:
  Buffers: shared hit=43 read=1
Planning Time: 0.187 ms
Execution Time: 0.203 ms
```

## Busca full-text por termo comum ('logistica', ~1 em cada 4 empresas do dataset sintético)

```
Limit  (cost=0.00..60.43 rows=50 width=42) (actual time=0.013..0.122 rows=50.00 loops=1)
  Buffers: shared hit=8
  ->  Seq Scan on companies  (cost=0.00..8582.10 rows=7101 width=42) (actual time=0.013..0.119 rows=50.00 loops=1)
        Filter: ((organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid) AND (search_vector @@ '''logist'''::tsquery))
        Rows Removed by Filter: 134
        Buffers: shared hit=8
Planning:
  Buffers: shared hit=28 read=7
Planning Time: 1.700 ms
Execution Time: 0.134 ms
```

## Busca full-text pelo CNPJ exato de uma empresa (seletiva, deve bater 1 linha)

```
Bitmap Heap Scan on companies  (cost=329.84..5913.61 rows=1 width=42) (actual time=0.783..7.975 rows=1.00 loops=1)
  Recheck Cond: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
  Filter: (search_vector @@ '''00.000.000'' & ''/0001-00'''::tsquery)
  Rows Removed by Filter: 29999
  Heap Blocks: exact=967
  Buffers: shared hit=962 read=30
  ->  Bitmap Index Scan on companies_org_created_idx  (cost=0.00..329.84 rows=30071 width=0) (actual time=0.682..0.682 rows=30000.00 loops=1)
        Index Cond: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
        Index Searches: 1
        Buffers: shared hit=25
Planning:
  Buffers: shared hit=7 read=2
Planning Time: 0.134 ms
Execution Time: 8.019 ms
```

## Similaridade trigram contra termo comum ('Acme Comercio', tolerante a erro)

```
Limit  (cost=9723.61..9723.66 rows=20 width=30) (actual time=136.801..136.804 rows=20.00 loops=1)
  Buffers: shared hit=378
  ->  Sort  (cost=9723.61..9724.36 rows=301 width=30) (actual time=136.800..136.801 rows=20.00 loops=1)
        Sort Key: (similarity(f_unaccent(name), 'Acme Comercio'::text)) DESC
        Sort Method: top-N heapsort  Memory: 26kB
        Buffers: shared hit=378
        ->  Index Only Scan using companies_org_name_idx on companies  (cost=0.43..9715.60 rows=301 width=30) (actual time=1.374..136.232 rows=3426.00 loops=1)
              Index Cond: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
              Filter: (f_unaccent(name) % 'Acme Comercio'::text)
              Rows Removed by Filter: 26574
              Heap Fetches: 3
              Index Searches: 1
              Buffers: shared hit=375
Planning:
  Buffers: shared hit=16
Planning Time: 0.348 ms
Execution Time: 136.830 ms
```

## Similaridade trigram contra o nome exato de uma empresa (seletiva)

```
Limit  (cost=9723.61..9723.66 rows=20 width=30) (actual time=150.754..150.756 rows=20.00 loops=1)
  Buffers: shared hit=375
  ->  Sort  (cost=9723.61..9724.36 rows=301 width=30) (actual time=150.753..150.754 rows=20.00 loops=1)
        Sort Key: (similarity(f_unaccent(name), 'Sao Jose Engenharia 0'::text)) DESC
        Sort Method: top-N heapsort  Memory: 26kB
        Buffers: shared hit=375
        ->  Index Only Scan using companies_org_name_idx on companies  (cost=0.43..9715.60 rows=301 width=30) (actual time=6.195..150.454 rows=1805.00 loops=1)
              Index Cond: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
              Filter: (f_unaccent(name) % 'Sao Jose Engenharia 0'::text)
              Rows Removed by Filter: 28195
              Heap Fetches: 3
              Index Searches: 1
              Buffers: shared hit=375
Planning Time: 0.134 ms
Execution Time: 150.771 ms
```

## Busca semântica pgvector (ANN, HNSW, cosine)

```
Limit  (cost=162.84..162.86 rows=10 width=24) (actual time=7.045..7.047 rows=10.00 loops=1)
  Buffers: shared hit=6059
  InitPlan 1
    ->  Limit  (cost=0.00..0.18 rows=1 width=18) (actual time=0.008..0.009 rows=1.00 loops=1)
          Buffers: shared hit=2
          ->  Seq Scan on company_embeddings company_embeddings_1  (cost=0.00..184.50 rows=1000 width=18) (actual time=0.008..0.008 rows=1.00 loops=1)
                Filter: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
                Rows Removed by Filter: 6
                Buffers: shared hit=2
  ->  Sort  (cost=162.65..165.15 rows=1000 width=24) (actual time=7.045..7.045 rows=10.00 loops=1)
        Sort Key: ((company_embeddings.embedding <=> (InitPlan 1).col1))
        Sort Method: top-N heapsort  Memory: 26kB
        Buffers: shared hit=6059
        ->  Bitmap Heap Scan on company_embeddings  (cost=44.04..141.04 rows=1000 width=24) (actual time=0.159..6.907 rows=1000.00 loops=1)
              Recheck Cond: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
              Heap Blocks: exact=15
              Buffers: shared hit=6056
              ->  Bitmap Index Scan on company_embeddings_org_idx  (cost=0.00..43.79 rows=1000 width=0) (actual time=0.060..0.060 rows=1000.00 loops=1)
                    Index Cond: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
                    Index Searches: 1
                    Buffers: shared hit=11
Planning:
  Buffers: shared hit=94
Planning Time: 0.591 ms
Execution Time: 7.075 ms
```

## Trilha de auditoria de uma empresa (tela 360, doc 04)

```
Limit  (cost=0.30..68.21 rows=50 width=31) (actual time=0.011..0.026 rows=50.00 loops=1)
  Buffers: shared hit=7
  ->  Index Scan Backward using audit_log_org_created_idx on audit_log  (cost=0.30..40002.27 rows=29456 width=31) (actual time=0.010..0.023 rows=50.00 loops=1)
        Index Cond: (organization_id = (NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid)
        Index Searches: 1
        Buffers: shared hit=7
Planning:
  Buffers: shared hit=61
Planning Time: 0.184 ms
Execution Time: 0.036 ms
```
