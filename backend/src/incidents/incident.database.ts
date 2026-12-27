
import Database from 'better-sqlite3';
import type {
  Incident,
  IncidentEvent,
  PrivateMessage,
} from './incident.types.js';

export interface IncidentRecord {
  incident: Incident;
  ownerTokenHash: string;
  participantTokenHashes: Record<string, string>;
  events: IncidentEvent[];
  privateMessages: PrivateMessage[];
}

export class IncidentDatabase {
  private db: Database.Database;

  constructor(path: string = ':memory:') {
    this.db = new Database(path);

    this.db.pragma('journal_mode = WAL');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL
      );
    `);
  }

  loadAll(): IncidentRecord[] {
    const rows = this.db
      .prepare('SELECT data FROM incidents')
      .all() as { data: string }[];

    return rows.map((row) => JSON.parse(row.data) as IncidentRecord);
  }

  save(record: IncidentRecord): void {
    this.db.prepare(`
      INSERT INTO incidents (id, data)
      VALUES (?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data
    `).run(record.incident.id, JSON.stringify(record));
  }

  close(): void {
    this.db.close();
  }
}
