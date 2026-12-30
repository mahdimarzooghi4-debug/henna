"use client";
import {AdminAccess} from "../../../../components/admin-shell";
import {AdminOrderDirectory} from "../../../../components/admin-order-directory";
export default function Page(){return <AdminAccess roles={["admin","operations"]}><AdminOrderDirectory logistics/></AdminAccess>}
