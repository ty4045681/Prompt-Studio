import type { PromptBundle, RequestContext } from "@/types/studio";

export interface PublishResult {
  published: boolean;
  version?: string;
  target: string;
}

/**
 * Extension seam for publishing an approved PromptBundle to a production
 * recommendation configuration service or GitOps repository.
 */
export interface PromptPublisher {
  publish(bundle: PromptBundle, ctx: RequestContext): Promise<PublishResult>;
}
