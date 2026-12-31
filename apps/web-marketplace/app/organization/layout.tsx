import type {ReactNode} from "react";
import {OrganizationShell} from "../../components/organization-shell";
export default function Layout({children}:{children:ReactNode}){return <OrganizationShell>{children}</OrganizationShell>;}
