export const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: "001_initial",
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS markets (
        id TEXT PRIMARY KEY,
        nombre TEXT NOT NULL,
        partido TEXT NOT NULL,
        zonas_json TEXT NOT NULL,
        activo INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        nombre TEXT NOT NULL,
        market_id TEXT NOT NULL,
        web TEXT,
        web_texto TEXT,
        instagram TEXT,
        instagram_url TEXT,
        telefono TEXT,
        direccion TEXT,
        familia TEXT NOT NULL,
        modo TEXT NOT NULL,
        estado TEXT NOT NULL,
        adapter_id TEXT,
        ultima_corrida TEXT,
        ultimo_error TEXT,
        observaciones TEXT,
        casas_anuncia INTEGER,
        cargadas_planilla INTEGER,
        extras_json TEXT,
        FOREIGN KEY (market_id) REFERENCES markets(id)
      );

      CREATE TABLE IF NOT EXISTS properties (
        id INTEGER PRIMARY KEY,
        market_id TEXT NOT NULL,
        direccion_publicada TEXT,
        direccion_normalizada TEXT,
        zona TEXT,
        partido TEXT NOT NULL,
        tipo TEXT,
        precio_referencia REAL,
        moneda TEXT,
        ambientes INTEGER,
        dormitorios INTEGER,
        banos INTEGER,
        cochera TEXT,
        m2_cubiertos REAL,
        m2_terreno REAL,
        m2_libres REAL,
        medidas_lote TEXT,
        apto_credito TEXT,
        estado_aviso TEXT,
        alquilada_reservada TEXT,
        dos_o_mas_viviendas TEXT,
        antiguedad_anios REAL,
        detalles TEXT,
        inmobiliaria TEXT,
        avisos_unificados INTEGER,
        lat REAL,
        lng REAL,
        precision_mapa TEXT,
        punto_mapa TEXT,
        nivel_revision TEXT,
        resultado_criterios TEXT,
        requisitos_confirmados INTEGER,
        entra_en_presupuesto TEXT,
        independiente TEXT,
        habitable TEXT,
        patio TEXT,
        ampliable TEXT,
        duplicate_group_id TEXT,
        notas TEXT,
        shortlist INTEGER NOT NULL DEFAULT 0,
        shortlist_orden INTEGER,
        candidata INTEGER NOT NULL DEFAULT 0,
        descartada INTEGER NOT NULL DEFAULT 0,
        favorita INTEGER NOT NULL DEFAULT 0,
        por_que TEXT,
        que_preguntar TEXT,
        evaluacion_preferencias TEXT,
        motivos_no_cumple TEXT,
        datos_a_verificar TEXT,
        mi_interes TEXT,
        zona_preferida TEXT,
        extras_json TEXT,
        origen_datos TEXT,
        imported_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (market_id) REFERENCES markets(id)
      );

      CREATE TABLE IF NOT EXISTS listings (
        id TEXT PRIMARY KEY,
        source_id TEXT,
        source_listing_id TEXT,
        property_id INTEGER,
        url_aviso TEXT,
        url_mapa TEXT,
        url_mapa_direccion TEXT,
        operacion TEXT NOT NULL,
        tipo TEXT,
        precio REAL,
        moneda TEXT,
        precio_texto TEXT,
        direccion_publicada TEXT,
        zona TEXT,
        partido TEXT,
        m2_cubiertos REAL,
        m2_terreno REAL,
        m2_libres REAL,
        medidas_lote TEXT,
        ambientes INTEGER,
        dormitorios INTEGER,
        banos INTEGER,
        cochera TEXT,
        apto_credito TEXT,
        estado_aviso TEXT,
        alquilada_reservada TEXT,
        descripcion TEXT,
        detalles TEXT,
        lat REAL,
        lng REAL,
        precision_mapa TEXT,
        nivel_revision TEXT,
        inmobiliaria TEXT,
        rol TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        raw_ref TEXT,
        extras_json TEXT,
        FOREIGN KEY (source_id) REFERENCES sources(id),
        FOREIGN KEY (property_id) REFERENCES properties(id)
      );

      CREATE TABLE IF NOT EXISTS listing_properties (
        listing_id TEXT NOT NULL,
        property_id INTEGER NOT NULL,
        PRIMARY KEY (listing_id, property_id),
        FOREIGN KEY (listing_id) REFERENCES listings(id),
        FOREIGN KEY (property_id) REFERENCES properties(id)
      );

      CREATE TABLE IF NOT EXISTS criteria (
        key TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        value TEXT,
        value_number REAL,
        description TEXT,
        grupo TEXT
      );

      CREATE TABLE IF NOT EXISTS shortlist (
        property_id INTEGER PRIMARY KEY,
        orden INTEGER NOT NULL,
        seleccion TEXT,
        por_que TEXT,
        que_preguntar TEXT,
        extras_json TEXT,
        FOREIGN KEY (property_id) REFERENCES properties(id)
      );

      CREATE TABLE IF NOT EXISTS candidates (
        property_id INTEGER PRIMARY KEY,
        orden INTEGER NOT NULL,
        evaluacion TEXT,
        extras_json TEXT,
        FOREIGN KEY (property_id) REFERENCES properties(id)
      );

      CREATE TABLE IF NOT EXISTS seed_documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS price_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        listing_id TEXT,
        property_id INTEGER,
        precio REAL,
        moneda TEXT,
        captured_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scrape_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        estado TEXT,
        altas INTEGER,
        bajas INTEGER,
        cambios INTEGER,
        errores TEXT
      );

      CREATE TABLE IF NOT EXISTS geocode_cache (
        query_normalizada TEXT PRIMARY KEY,
        lat REAL,
        lng REAL,
        precision TEXT,
        proveedor TEXT,
        captured_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id TEXT,
        url TEXT,
        motivo TEXT,
        prioridad INTEGER,
        estado TEXT,
        resultado_propuesto TEXT,
        aceptado_por TEXT
      );

      CREATE TABLE IF NOT EXISTS import_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        source_file TEXT,
        summary_json TEXT
      );
    `,
  },
  {
    id: "002_geocoding_y_marcas",
    sql: `
      -- El punto geocodificado va aparte del de la planilla: reimportar no lo pisa.
      ALTER TABLE properties ADD COLUMN geo_lat REAL;
      ALTER TABLE properties ADD COLUMN geo_lng REAL;
      ALTER TABLE properties ADD COLUMN geo_precision TEXT;
      ALTER TABLE properties ADD COLUMN geo_proveedor TEXT;

      ALTER TABLE geocode_cache ADD COLUMN detalle TEXT;

      -- Lo que editó el usuario manda sobre la planilla.
      ALTER TABLE properties ADD COLUMN notas_editadas INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE properties ADD COLUMN shortlist_editada INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE properties ADD COLUMN por_que_editado INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE properties ADD COLUMN que_preguntar_editado INTEGER NOT NULL DEFAULT 0;

      -- Ediciones hechas antes de que existieran estas columnas.
      UPDATE properties SET notas_editadas = 1 WHERE notas IS NOT NULL;
      UPDATE properties SET shortlist_editada = 1
        WHERE shortlist = 0 AND shortlist_orden IS NOT NULL;
      UPDATE properties SET shortlist_editada = 1, por_que_editado = 1, que_preguntar_editado = 1
        WHERE id IN (SELECT property_id FROM shortlist WHERE extras_json IS NULL);
      UPDATE properties SET por_que_editado = 1 WHERE id IN (
        SELECT s.property_id FROM shortlist s JOIN properties p ON p.id = s.property_id
        WHERE s.extras_json IS NOT NULL AND COALESCE(p.por_que, '') <>
          TRIM(COALESCE(json_extract(s.extras_json, '$."Por qué"'), '')));
      UPDATE properties SET que_preguntar_editado = 1 WHERE id IN (
        SELECT s.property_id FROM shortlist s JOIN properties p ON p.id = s.property_id
        WHERE s.extras_json IS NOT NULL AND COALESCE(p.que_preguntar, '') <>
          TRIM(COALESCE(json_extract(s.extras_json, '$."Qué preguntar"'), '')));

      CREATE INDEX IF NOT EXISTS idx_listings_property ON listings(property_id);
    `,
  },
  {
    id: "003_motor_de_criterios",
    sql: `
      -- Lo leído en el aviso, separado de lo que se calcula con los metros libres.
      ALTER TABLE properties ADD COLUMN patio_aviso TEXT;
      ALTER TABLE properties ADD COLUMN ampliable_aviso TEXT;
      -- Lo que daba la planilla, para comparar contra el motor.
      ALTER TABLE properties ADD COLUMN planilla_json TEXT;

      ALTER TABLE criteria ADD COLUMN valor_planilla REAL;
      UPDATE criteria SET valor_planilla = value_number;
    `,
  },
  {
    id: "004_scraping",
    sql: `
      -- Identidad del aviso en su web: sirve para no duplicarlo entre corridas.
      ALTER TABLE listings ADD COLUMN clave TEXT;
      ALTER TABLE listings ADD COLUMN scrape_source_id TEXT;
      ALTER TABLE listings ADD COLUMN scraped_at TEXT;
      ALTER TABLE listings ADD COLUMN ficha_at TEXT;
      ALTER TABLE listings ADD COLUMN antiguedad_anios REAL;
      CREATE UNIQUE INDEX idx_listings_clave ON listings(clave) WHERE clave IS NOT NULL;
      CREATE INDEX idx_price_history_listing ON price_history(listing_id, captured_at);

      -- 'planilla' o 'scrape': las casas nuevas no tienen fila en la planilla.
      ALTER TABLE properties ADD COLUMN origen TEXT NOT NULL DEFAULT 'planilla';
      -- Entradas originales, para comparar con la planilla aunque el aviso cambie.
      UPDATE properties SET planilla_json = json_set(planilla_json, '$.datos', json_object(
        'precio', precio_referencia, 'm2Libres', m2_libres, 'independiente', independiente,
        'habitable', habitable, 'patioSegunAviso', patio_aviso,
        'ampliableSegunAviso', ampliable_aviso)) WHERE planilla_json IS NOT NULL;

      ALTER TABLE scrape_runs ADD COLUMN leidos INTEGER;
      ALTER TABLE scrape_runs ADD COLUMN fichas INTEGER;
      ALTER TABLE scrape_runs ADD COLUMN precios INTEGER;
      ALTER TABLE scrape_runs ADD COLUMN pedidos INTEGER;
      ALTER TABLE scrape_runs ADD COLUMN motivo TEXT;
      ALTER TABLE scrape_runs ADD COLUMN raw_dir TEXT;
      -- 1 si se cortó a mitad de camino y se puede seguir desde ahí.
      ALTER TABLE scrape_runs ADD COLUMN reanudable INTEGER NOT NULL DEFAULT 0;

      ALTER TABLE sources ADD COLUMN diagnosticada_at TEXT;
      ALTER TABLE sources ADD COLUMN diagnostico TEXT;
    `,
  },
  {
    id: "005_directorio_y_duplicados",
    sql: `
      -- Lo que se averiguó a mano de una web. El diagnóstico automático no lo pisa.
      ALTER TABLE sources ADD COLUMN nota TEXT;

      ALTER TABLE ai_queue ADD COLUMN clave TEXT;
      ALTER TABLE ai_queue ADD COLUMN property_id INTEGER;
      ALTER TABLE ai_queue ADD COLUMN created_at TEXT;
      CREATE UNIQUE INDEX idx_ai_queue_clave ON ai_queue(clave);

      -- Pares de casas que pueden ser la misma. a < b. Con decidido_at, lo resolvió el usuario.
      CREATE TABLE duplicate_pairs (
        a INTEGER NOT NULL,
        b INTEGER NOT NULL,
        origen TEXT NOT NULL,
        estado TEXT NOT NULL,
        puntaje REAL NOT NULL,
        a_favor TEXT NOT NULL,
        en_contra TEXT NOT NULL,
        decidido_at TEXT,
        PRIMARY KEY (a, b),
        CHECK (a < b)
      );
      CREATE INDEX idx_properties_grupo ON properties(duplicate_group_id);
    `,
  },
  {
    id: "006_actualizaciones_y_cola",
    sql: `
      -- Cada \`npm run update\`, con su resumen, para verlo en la app.
      CREATE TABLE updates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        market_id TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        resumen_json TEXT
      );

      ALTER TABLE ai_queue ADD COLUMN updated_at TEXT;
      -- Quién cargó el aviso si no lo leyó un adaptador. Null si lo leyó el código.
      ALTER TABLE listings ADD COLUMN cargado_por TEXT;
      CREATE INDEX idx_listings_scrape_source ON listings(scrape_source_id);
    `,
  },
  {
    id: "007_rasgos",
    sql: `
      -- Lo que se encontró de cada característica propia, por clave.
      ALTER TABLE properties ADD COLUMN rasgos_json TEXT;
    `,
  },
];
