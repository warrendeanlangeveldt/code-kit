// Pure because Claude Code loads the mod without Node builtins.
export const denial = (event) => ({
  tool: event.tool_name,
  raw: event.tool_input,
  id: event.tool_use_id,
  agentType: event.agent_type,
  agentId: event.agent_id,
});
