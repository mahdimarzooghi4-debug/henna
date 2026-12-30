import {NextRequest} from "next/server";
import {forwardCooperation} from "../../../lib/server-workforce";
export const POST=(request:NextRequest)=>forwardCooperation(request);
