import React, { Suspense } from "react";
import { WorkflowBuilderHost } from "@/components/workflow/WorkflowBuilderHost";

export default function NewWorkflowPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-[#737373]">Loading workflow builder...</div>}>
      <WorkflowBuilderHost />
    </Suspense>
  );
}
