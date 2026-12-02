# @pixel-atelier/events

Shared zod schemas for PixelAtelier's real-time event stream (FR-022). The orchestrator emits these events, and the dashboard, the office view and notifications all consume them.

```ts
import { createEvent, parseEvent } from '@pixel-atelier/events';

const e = createEvent(
  'agent.tool_used',
  { tool: 'Edit', summary: 'Editing page.tsx' },
  { agentId: 'engineer' },
);
const incoming = parseEvent(JSON.parse(sseMessage.data)); // typed FactoryEvent
```

The event types and what the office does with each are listed in [architecture overview §5](../../docs/architecture/overview.md#5-event-model-fr-022).
