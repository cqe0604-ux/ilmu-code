import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    // Skip static files, images, and the extraction API.
    "/((?!_next/static|_next/image|favicon.ico|api/extract-receipt|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
