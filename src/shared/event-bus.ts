export type DomainEvent =
  | {
      type: "UserLoggedInEvent";
      occurredAt: string;
      payload: {
        userId: string;
        username: string;
        role: "branch_editor" | "main_maintainer";
        sessionId: string;
        isNewUser: boolean;
      };
    }
  | {
      type: "SessionEvictedEvent";
      occurredAt: string;
      payload: {
        userId: string;
        username: string;
        targetSessionId: string;
        replacedBySessionId: string;
        replacedByDevice: string;
      };
    }
  | {
      type: "SessionExpiredEvent";
      occurredAt: string;
      payload: {
        userId: string;
        targetSessionId: string;
      };
    }
  | {
      type: "MainBranchUpdatedEvent";
      occurredAt: string;
      payload: {
        seq: number;
        commitId: string;
        sourceBranch: string;
        actorUserId: string;
        actorUsername: string;
        summary: string;
        mergeRequestId: string | null;
      };
    }
  | {
      type: "MergeRequestUpdatedEvent";
      occurredAt: string;
      payload: {
        mergeRequestId: string;
        sourceBranch: string;
        status: string;
        actorUserId: string;
        actorUsername: string;
      };
    }
  | {
      type: "RoleChangedEvent";
      occurredAt: string;
      payload: {
        targetUserId: string;
        targetUsername: string;
        newRole: "branch_editor" | "main_maintainer";
        actorUserId: string;
        actorUsername: string;
      };
    };

export type DomainEventType = DomainEvent["type"];
export type DomainEventHandler<T extends DomainEvent = DomainEvent> = (event: T) => void;

export interface EventBus {
  publish(event: DomainEvent): void;
  subscribe<K extends DomainEventType>(
    eventType: K,
    handler: DomainEventHandler<Extract<DomainEvent, { type: K }>>,
  ): () => void;
  subscribeAll(handler: DomainEventHandler): () => void;
}

export class InMemoryEventBus implements EventBus {
  private readonly typedHandlers = new Map<DomainEventType, Set<DomainEventHandler>>();
  private readonly allHandlers = new Set<DomainEventHandler>();

  publish(event: DomainEvent): void {
    const specific = this.typedHandlers.get(event.type);
    if (specific) {
      for (const handler of specific) {
        try {
          handler(event);
        } catch (err) {
          console.error(`[EventBus] Handler error for ${event.type}:`, err);
        }
      }
    }
    for (const handler of this.allHandlers) {
      try {
        handler(event);
      } catch (err) {
        console.error(`[EventBus] Wildcard handler error for ${event.type}:`, err);
      }
    }
  }

  subscribe<K extends DomainEventType>(
    eventType: K,
    handler: DomainEventHandler<Extract<DomainEvent, { type: K }>>,
  ): () => void {
    let set = this.typedHandlers.get(eventType);
    if (!set) {
      set = new Set();
      this.typedHandlers.set(eventType, set);
    }
    const wrapped = handler as DomainEventHandler;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  subscribeAll(handler: DomainEventHandler): () => void {
    this.allHandlers.add(handler);
    return () => {
      this.allHandlers.delete(handler);
    };
  }
}
