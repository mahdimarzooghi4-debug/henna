namespace Hana.Infrastructure.Commerce;

/// Legacy null is the original SUPPORT contract. Welfare never posts to a
/// household credit ledger or participates in the supportive allocation model.
public static class CreditLedgerAccounts
{
 public static string Kind(string? kind)=>kind switch{null or "SUPPORT"=>"SUPPORT","WELFARE"=>"WELFARE",_=>throw new CommerceConflict("CREDIT_FUND_KIND_INVALID")};
 public static string ProgramKind(CreditProgram p)=>p.ProgramKind switch{null or "SUPPORTIVE"=>"SUPPORT","WELFARE"=>"WELFARE",_=>throw new CommerceConflict("CREDIT_FUND_KIND_INVALID")};
 public static string Grant(Guid? id,string? kind)=>(Kind(kind)=="WELFARE"?"EMPLOYEE_CREDIT:":"HOUSEHOLD_CREDIT:")+id;
 public static string Order(Guid id,string? kind)=>(Kind(kind)=="WELFARE"?"ORDER_WELFARE:":"ORDER_CREDIT:")+id;
 public static string Program(Guid id,string? kind)=>(Kind(kind)=="WELFARE"?"WELFARE_PROGRAM_AVAILABLE:":"PROGRAM_AVAILABLE:")+id;
}
