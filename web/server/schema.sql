PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS access_role (
  code TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, permissions TEXT NOT NULL CHECK(json_valid(permissions)),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE IF NOT EXISTS account (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  displayName TEXT NOT NULL, passwordHash TEXT NOT NULL,
  role TEXT NOT NULL REFERENCES access_role(code),
  createdAt TEXT NOT NULL DEFAULT (datetime('now','+8 hours')), lastLoginAt TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1))
) STRICT;
-- 全站只持久化演示开关。访客账号、登录、库存和日志始终留在独立的练习库。
CREATE TABLE IF NOT EXISTS demo_setting (
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
) STRICT;
INSERT INTO demo_setting(id,enabled) VALUES(1,0) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES account(id),
  csrf TEXT NOT NULL, expires INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS operation_log (
  id INTEGER PRIMARY KEY, userId INTEGER REFERENCES account(id), operator TEXT NOT NULL,
  createdAt TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT NOT NULL, ip TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE TABLE IF NOT EXISTS product (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  category TEXT NOT NULL, form TEXT NOT NULL, series TEXT NOT NULL, spec TEXT NOT NULL,
  material TEXT NOT NULL, color TEXT NOT NULL, unit TEXT NOT NULL,
  stdLayers INTEGER NOT NULL CHECK(stdLayers>0), piecesPerLayer INTEGER NOT NULL CHECK(piecesPerLayer>0),
  safetyStock INTEGER NOT NULL CHECK(safetyStock>=0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1))
) STRICT;
CREATE TABLE IF NOT EXISTS location (
  code TEXT PRIMARY KEY, area TEXT NOT NULL, maxLayers INTEGER NOT NULL CHECK(maxLayers>0),
  maxHeight REAL NOT NULL CHECK(maxHeight>0), capacity INTEGER NOT NULL CHECK(capacity>0),
  maxWeight REAL NOT NULL CHECK(maxWeight>0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), note TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE TABLE IF NOT EXISTS lot (
  batch TEXT PRIMARY KEY, product TEXT NOT NULL REFERENCES product(code), productionDate TEXT NOT NULL,
  source TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS stack (
  stack TEXT PRIMARY KEY, location TEXT NOT NULL REFERENCES location(code), inboundAt TEXT NOT NULL,
  separator TEXT NOT NULL, height REAL NOT NULL CHECK(height>=0), weight REAL NOT NULL CHECK(weight>=0),
  status TEXT NOT NULL CHECK(status IN ('待包装','待检','暂停')), label TEXT NOT NULL, note TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, present INTEGER NOT NULL DEFAULT 1 CHECK(present IN(0,1)),
  obstructionNote TEXT NOT NULL DEFAULT ''
) STRICT;
-- 历史堆垛保留原位置。释放后允许新堆垛占用同一托盘位。
CREATE UNIQUE INDEX IF NOT EXISTS one_present_stack_per_location ON stack(location) WHERE present=1;
CREATE UNIQUE INDEX IF NOT EXISTS unique_nonempty_label ON stack(label) WHERE label<>'';
CREATE TABLE IF NOT EXISTS stack_item (
  stack TEXT NOT NULL REFERENCES stack(stack), batch TEXT NOT NULL REFERENCES lot(batch),
  piecesPerLayer INTEGER NOT NULL CHECK(piecesPerLayer>0), layers INTEGER NOT NULL CHECK(layers>=0),
  qty INTEGER NOT NULL CHECK(qty>=0), inboundAt TEXT NOT NULL, PRIMARY KEY(stack,batch), CHECK((qty=0)=(layers=0))
) STRICT;
CREATE INDEX IF NOT EXISTS stack_item_by_batch ON stack_item(batch);
CREATE TABLE IF NOT EXISTS document (
  number TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('RK','CK','PD','HC')),
  createdAt TEXT NOT NULL, userId INTEGER NOT NULL REFERENCES account(id), operator TEXT NOT NULL,
  note TEXT NOT NULL, target TEXT NOT NULL, recipient TEXT NOT NULL, reviewer TEXT NOT NULL,
  reversalOf TEXT UNIQUE REFERENCES document(number)
) STRICT;
CREATE TABLE IF NOT EXISTS inventory_txn (
  txn TEXT PRIMARY KEY, orderNo TEXT NOT NULL REFERENCES document(number),
  stack TEXT NOT NULL, batch TEXT NOT NULL, location TEXT NOT NULL REFERENCES location(code),
  beforeQty INTEGER NOT NULL CHECK(beforeQty>=0), change INTEGER NOT NULL,
  afterQty INTEGER NOT NULL CHECK(afterQty>=0 AND afterQty=beforeQty+change),
  beforeLayers INTEGER NOT NULL, afterLayers INTEGER NOT NULL,
  beforeHeight REAL NOT NULL, afterHeight REAL NOT NULL, beforeWeight REAL NOT NULL, afterWeight REAL NOT NULL,
  FOREIGN KEY(stack,batch) REFERENCES stack_item(stack,batch)
) STRICT;
CREATE INDEX IF NOT EXISTS txn_by_stack ON inventory_txn(stack,batch);
CREATE TABLE IF NOT EXISTS request_record (
  userId INTEGER NOT NULL REFERENCES account(id), endpoint TEXT NOT NULL, requestKey TEXT NOT NULL,
  digest TEXT NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(userId, endpoint, requestKey)
) STRICT;
CREATE TABLE IF NOT EXISTS sequence (
  name TEXT PRIMARY KEY, value INTEGER NOT NULL
) STRICT;
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON inventory_txn BEGIN SELECT RAISE(ABORT,'流水不可删除'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON inventory_txn BEGIN SELECT RAISE(ABORT,'流水不可修改'); END;
CREATE TRIGGER IF NOT EXISTS doc_no_delete BEFORE DELETE ON document BEGIN SELECT RAISE(ABORT,'已过账单据不可删除'); END;
CREATE TRIGGER IF NOT EXISTS doc_no_update BEFORE UPDATE ON document BEGIN SELECT RAISE(ABORT,'已过账单据不可修改'); END;
