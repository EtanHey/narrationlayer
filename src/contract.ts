export interface McpToolContract {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties?: boolean;
  };
}

// SpokenLayer's tools (formerly NarrationLayer's). Each one is also served under its NarrationLayer name, below.
const SPOKENLAYER_TOOLS: McpToolContract[] = [
  {
    name: "spokenlayer_create_job",
    description: "Create a queued narration job from an inline job or job JSON path.",
    inputSchema: {
      type: "object",
      properties: {
        job: { type: "object" },
        job_path: { type: "string" },
      },
      additionalProperties: false,
      required: [],
    },
  },
  {
    name: "spokenlayer_render_job",
    description: "Render a queued narration job and return final status plus manifest.",
    inputSchema: {
      type: "object",
      properties: {
        job_id: { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", description: "1-128 ASCII letters, digits, dots, underscores or hyphens, starting with a letter or digit." },
      },
      additionalProperties: false,
      required: ["job_id"],
    },
  },
  {
    name: "spokenlayer_get_status",
    description: "Get stable status for one narration job.",
    inputSchema: {
      type: "object",
      properties: {
        job_id: { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", description: "1-128 ASCII letters, digits, dots, underscores or hyphens, starting with a letter or digit." },
      },
      additionalProperties: false,
      required: ["job_id"],
    },
  },
  {
    name: "spokenlayer_get_result",
    description: "Get the stored job and render manifest for one narration job.",
    inputSchema: {
      type: "object",
      properties: {
        job_id: { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", description: "1-128 ASCII letters, digits, dots, underscores or hyphens, starting with a letter or digit." },
      },
      additionalProperties: false,
      required: ["job_id"],
    },
  },
  {
    name: "spokenlayer_list_jobs",
    description: "List stored narration job IDs.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
      required: [],
    },
  },
];

/** NarrationLayer's tool names, still listed and callable: old name -> SpokenLayer name. */
export const LEGACY_MCP_TOOL_ALIASES: Readonly<Record<string, string>> = {
  create_narration_job: "spokenlayer_create_job",
  render_narration_job: "spokenlayer_render_job",
  get_narration_status: "spokenlayer_get_status",
  get_narration_result: "spokenlayer_get_result",
  list_narration_jobs: "spokenlayer_list_jobs",
};

/** Every tool the server lists: the SpokenLayer names, then each NarrationLayer name with the same input schema. */
export const SPOKENLAYER_MCP_TOOLS: McpToolContract[] = [
  ...SPOKENLAYER_TOOLS,
  ...Object.entries(LEGACY_MCP_TOOL_ALIASES).map(([alias, name]) => {
    const tool = SPOKENLAYER_TOOLS.find((candidate) => candidate.name === name)!;
    return { ...tool, name: alias, description: `Deprecated alias of ${name} (its NarrationLayer name). ${tool.description}` };
  }),
];

/** @deprecated NarrationLayer's name for SPOKENLAYER_MCP_TOOLS. */
export const NARRATION_MCP_TOOLS: McpToolContract[] = SPOKENLAYER_MCP_TOOLS;

/** The SpokenLayer name for a tool name, whether it is already one or one of NarrationLayer's names. */
export function canonicalMcpToolName(name: string): string {
  return Object.hasOwn(LEGACY_MCP_TOOL_ALIASES, name) ? LEGACY_MCP_TOOL_ALIASES[name]! : name;
}
