
const pool = require("./database");

async function testConnection() {
    try {
        const result = await pool.query("SELECT NOW() AS current_time");

        console.log("SUCCESS: Connected to Supabase!");
        console.log("Database time:", result.rows[0].current_time);
    } catch (error) {
        console.error("CONNECTION FAILED:", error.message);
    } finally {
        await pool.end();
    }
}

testConnection();
