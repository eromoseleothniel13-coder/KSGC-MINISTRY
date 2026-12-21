
const Database = require("better-sqlite3");
const path = require("path");

const db = new Database(
    path.join(__dirname, "ksgc.db"),
    { readonly: true }
);

try {
    const tables = db.prepare(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
        AND name NOT LIKE 'sqlite_%'
        ORDER BY name
    `).all();

    for (const table of tables) {
        console.log(`\n--- ${table.name} ---`);

        const columns = db.prepare(
            `PRAGMA table_info("${table.name}")`
        ).all();

        for (const column of columns) {
            console.log(
                `${column.name} | ${column.type} | ` +
                `NOT NULL: ${column.notnull} | ` +
                `PRIMARY KEY: ${column.pk}`
            );
        }
    }
} catch (error) {
    console.error(error.message);
} finally {
    db.close();
}
