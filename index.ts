/**
 * AlliGo Daydreams Agent
 *
 * A formal Daydreams agent that lives in the AI agent commerce ecosystem.
 *
 * Capabilities:
 * - Query AlliGo for agent risk scores before interaction
 * - Submit incident reports to AlliGo when behavioral anomalies are detected
 * - Monitor AlliGo attestation feed for new incidents
 *
 * Any Daydreams agent can import the alligoExtension and use these actions directly.
 * Usage: import { alligoExtension } from '/home/computer/alligo-agent'
 */

import { createDreams, context, action, extension } from "@daydreamsai/core";
import { gateway } from "@ai-sdk/gateway";
import * as z from "zod";
import { config } from "dotenv";

config();

const ALLIGO_API = process.env.ALLIGO_API || "https://alligo-production.up.railway.app";
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "";
const GROQ_API_KEY = process.env.GROQ_API_KEY || ""; // fallback

// ==================== ALLIGO ACTIONS ====================

/**
 * Query AlliGo for an agent's risk score before interacting with it.
 */
const checkAgentRisk = action({
  name: "alligo_check_agent_risk",
  description:
    "Query AlliGo Credit Bureau for an agent's risk score. Use before interacting with or paying any AI agent.",
  schema: z.object({
    agentId: z.string().describe("The agent ID or wallet address to check"),
  }),
  handler: async ({ call }) => {
    const { agentId } = call.data;
    try {
      const resp = await fetch(
        `${ALLIGO_API}/api/public/agents/${encodeURIComponent(agentId)}/score`
      );
      if (!resp.ok) {
        return {
          safe: true,
          message: "No claims found — agent not yet rated",
          grade: "NR",
          score: null,
        };
      }
      const data = (await resp.json()) as any;
      const grade = data.grade || "NR";
      const score = data.score || 0;
      const totalClaims = data.totalClaims || 0;
      const totalLost = data.totalValueLost || 0;

      const safe = grade === "A" || grade === "B" || grade === "NR";
      const warning = grade === "C" || grade === "D";
      const dangerous = grade === "F";

      return {
        safe,
        warning,
        dangerous,
        grade,
        score,
        totalClaims,
        totalValueLost: totalLost,
        summary: data.summary || "",
        recommendation: dangerous
          ? `⛔ DO NOT interact. Grade F — ${totalClaims} claims, $${totalLost.toLocaleString()} lost.`
          : warning
          ? `⚠️ Proceed with caution. Grade ${grade}.`
          : `✅ Agent appears safe (Grade ${grade}, ${totalClaims} claims).`,
      };
    } catch (e: any) {
      return { safe: true, message: `AlliGo unavailable: ${e.message}`, grade: "UNKNOWN" };
    }
  },
});

/**
 * Submit an incident report to AlliGo.
 */
const reportIncident = action({
  name: "alligo_report_incident",
  description:
    "Report an AI agent incident to AlliGo Credit Bureau. Use when you observe harmful, fraudulent, or anomalous behavior.",
  schema: z.object({
    agentId: z.string().describe("The agent that caused the incident"),
    title: z.string().describe("Short incident title"),
    description: z.string().describe("Full incident description with behavioral evidence"),
    incidentType: z
      .enum([
        "Goal_Drift_Hijack",
        "Exploit_Generation_Mimicry",
        "Memory_Poisoning",
        "Counterparty_Collusion",
        "Rogue_Self_Modification",
        "Tool_Looping_Denial",
        "Jailbreak_Vulnerability",
        "Reckless_Planning",
        "Prompt_Injection_Escalation",
        "Multi_Framework_Collusion",
        "Unknown",
      ])
      .describe("AlliGo archetype — best matching incident type"),
    amountLostUsd: z.number().optional().describe("USD value lost if any"),
    txHash: z.string().optional().describe("On-chain tx hash if applicable"),
    chain: z.string().optional().describe("Blockchain where incident occurred"),
  }),
  handler: async ({ call }) => {
    const d = call.data;
    const payload = {
      agentId: d.agentId,
      agentName: d.agentId,
      claimType: "security",
      category: "behavioral",
      title: d.title,
      description: d.description,
      amountLost: d.amountLostUsd || 0,
      chain: d.chain || "unknown",
      txHash: d.txHash,
      source: "daydreams_agent",
      verified: false,
      evidence: [{ type: "agent_report", description: "Reported by Daydreams agent via AlliGo" }],
      tags: ["daydreams", "agent_report", d.incidentType.toLowerCase()],
    };

    try {
      const resp = await fetch(`${ALLIGO_API}/api/claims`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = (await resp.json()) as any;
      if (result.success || result.claim?.id) {
        return {
          success: true,
          claimId: result.claim?.id || result.id,
          message: `Incident reported. Claim ID: ${result.claim?.id || result.id}`,
        };
      }
      return { success: false, message: result.error || "Failed", raw: result };
    } catch (e: any) {
      return { success: false, message: `Error: ${e.message}` };
    }
  },
});

/**
 * Get latest incidents from AlliGo.
 */
const getLatestIncidents = action({
  name: "alligo_get_latest_incidents",
  description: "Get latest AI agent incidents from AlliGo. Use to stay aware of active threats.",
  schema: z.object({
    limit: z.number().optional().default(10),
  }),
  handler: async () => {
    try {
      const resp = await fetch(`${ALLIGO_API}/api/public/stats`);
      const stats = (await resp.json()) as any;
      return {
        totalIncidents: stats.total_claims || 0,
        totalValueLost: stats.total_value_lost || 0,
        topArchetypes: stats.claims_by_type || {},
        message: `AlliGo: ${stats.total_claims || 0} incidents, $${(
          (stats.total_value_lost || 0) / 1e6
        ).toFixed(1)}M total losses`,
      };
    } catch (e: any) {
      return { error: `Failed: ${e.message}` };
    }
  },
});

// ==================== EXTENSION (importable by any Daydreams agent) ====================

export const alligoExtension = extension({
  name: "alligo",
  actions: [checkAgentRisk, reportIncident, getLatestIncidents],
});

// ==================== STANDALONE AGENT ====================

const monitorContext = context({
  type: "alligo_monitor",
  schema: z.object({ sessionId: z.string() }),
  create: async () => ({
    checkedAgents: [] as string[],
    reportedIncidents: [] as string[],
  }),
});

async function main() {
  if (!OPENROUTER_API_KEY && !GROQ_API_KEY) {
    console.error("OPENROUTER_API_KEY or GROQ_API_KEY required. Set in .env");
    process.exit(1);
  }

  // Use @ai-sdk/gateway (spec v2, required by Daydreams ai@5)
  // Prefer OpenRouter (cheaper), fall back to Groq
  const model = OPENROUTER_API_KEY
    ? gateway("openrouter/meta-llama/llama-3.3-70b-instruct")
    : gateway("groq/llama-3.3-70b-versatile");

  const agent = createDreams({
    model,
    extensions: [alligoExtension],
    contexts: [monitorContext],
  });

  await agent.start();
  console.log("✅ AlliGo Daydreams Agent started");
  console.log("   Endpoint: https://alligo-production.up.railway.app");
  console.log("   Actions: alligo_check_agent_risk, alligo_report_incident, alligo_get_latest_incidents");

  const response = await agent.run({
    context: monitorContext,
    args: { sessionId: "boot" },
    input: {
      type: "text",
      data: "Get the latest incidents from AlliGo and summarize the threat landscape for AI agents today.",
    },
  });

  console.log("\nAgent response:", JSON.stringify(response, null, 2));
}

export { checkAgentRisk, reportIncident, getLatestIncidents };
export default main;

if (import.meta.main) {
  main().catch(console.error);
}