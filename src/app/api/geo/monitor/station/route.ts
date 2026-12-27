import { failure, json, originCheck, payload } from "@/lib/business/http";
import { authenticateStation } from "@/lib/business/guestPlans";
import { guestWork } from "@/lib/business/guestWorker";

export async function POST(req: Request) {
  try {
    originCheck(req);
    const site = authenticateStation(req.headers.get("authorization"));
    return json(guestWork(site, await payload(req, 1024 * 1024)));
  } catch (e) {
    return failure(e);
  }
}
