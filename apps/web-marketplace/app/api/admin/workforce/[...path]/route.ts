import {NextRequest} from "next/server";
import {forwardWorkforce} from "../../../../../lib/server-workforce";
type Context={params:Promise<{path:string[]}>};
export const GET=async(request:NextRequest,context:Context)=>forwardWorkforce(request,(await context.params).path,"GET");
export const POST=async(request:NextRequest,context:Context)=>forwardWorkforce(request,(await context.params).path,"POST");
