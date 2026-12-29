// Refunds and cancellation: the visitor came to know how to get money back
// and how to stop a plan. What to expect after a request gets the tone step.
import DocPage from "./DocPage";
import type { PageProps } from "./registry";

export default function RefundPage(props: PageProps) {
  return <DocPage {...props} bandOn="what-to-expect" />;
}
