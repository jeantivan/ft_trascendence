import { handleAnalyticsExportRequest } from "@/lib/analytics/export";

export async function GET(request: Request): Promise<Response> {
  return handleAnalyticsExportRequest(request);
}
