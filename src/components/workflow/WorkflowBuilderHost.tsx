"use client";

import React from "react";
import { useSearchParams } from "next/navigation";
import { usePlatform } from "@/components/providers/PlatformProvider";
import { WorkflowEditor } from "@/components/workflow/WorkflowEditor";
import { FacebookWorkflowEditor } from "@/components/workflow/FacebookWorkflowEditor";

export function WorkflowBuilderHost() {
  const { platform } = usePlatform();
  const searchParams = useSearchParams();
  const queryPlatform = searchParams.get("platform")?.toUpperCase();
  const resolvedPlatform =
    queryPlatform === "FACEBOOK" || queryPlatform === "INSTAGRAM" ? queryPlatform : platform;

  if (resolvedPlatform === "FACEBOOK") {
    return <FacebookWorkflowEditor />;
  }

  return <WorkflowEditor />;
}
