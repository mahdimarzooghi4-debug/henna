"use client";
import {useState} from "react";
import {catalogPhotoValid,validCatalogRequest,type SellerCatalogRequest} from "../../../../packages/seller-commerce/catalog-request";
import type {BuyerProduct} from "../../lib/buyer-catalog";

async function photoFromFile(file:File){
 if(!file.type.startsWith("image/")||file.size>15000000)throw Error();
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();img.src=url;await img.decode();
  if(!img.naturalWidth||!img.naturalHeight)throw Error();
  const scale=Math.min(1,640/Math.max(img.naturalWidth,img.naturalHeight));
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  const ctx=canvas.getContext("2d");if(!ctx)throw Error();
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
  for(const q of [.7,.4,.2]){const data=canvas.toDataURL("image/jpeg",q).split(",")[1];if(catalogPhotoValid(data))return data;}
  throw Error();
 }finally{URL.revokeObjectURL(url);}
}
export function CatalogRequestForm({product,disabled,onSubmit}:{product:BuyerProduct|null;disabled:boolean;onSubmit:(request:SellerCatalogRequest)=>void}){
 const [open,setOpen]=useState(false),[name,setName]=useState(product?.name??""),[details,setDetails]=useState(""),[photo,setPhoto]=useState(""),[error,setError]=useState(""),[processing,setProcessing]=useState(false);
 const payload={productId:product?.id??null,name:(product?.name??name).trim(),details:details.trim(),photoBase64:photo};
 if(!open)return <button type="button" className="seller-commerce__refresh" disabled={disabled} onClick={()=>setOpen(true)}>{product?"درخواست افزودن عکس این کالا":"کالای موردنظر در کتابخانه نیست؟ درخواست افزودن کالا"}</button>;
 return <form className="seller-offer-new" onSubmit={e=>{e.preventDefault();if(!disabled&&validCatalogRequest(payload))onSubmit(payload);}}>
 <strong>{product?"پیشنهاد تصویر کالا برای بررسی":"پیشنهاد کالای جدید برای کاتالوگ حنا"}</strong>
 <p>تصویر و اطلاعات به پشتیبانی ارسال می‌شود. انتشار فقط پس از بررسی حنا انجام می‌شود.</p>
 {!product&&<label className="field"><span className="field__label">نام دقیق کالا</span><input className="field__input" value={name} onChange={e=>setName(e.target.value)} maxLength={120} disabled={disabled} required/></label>}
 <label className="field"><span className="field__label">توضیحات (برند، بارکد یا مشخصات روی بسته)</span><input className="field__input" value={details} onChange={e=>setDetails(e.target.value)} maxLength={500} required disabled={disabled}/></label>
 <label className="field"><span className="field__label">عکس واقعی کالا</span><input type="file" accept="image/*" disabled={disabled||processing} onChange={async e=>{const file=e.target.files?.[0];setPhoto("");setError("");if(!file)return;setProcessing(true);try{setPhoto(await photoFromFile(file));}catch{setError("تصویر قابل خواندن نیست یا حجم آن زیاد است؛ تصویر دیگری انتخاب کنید.");}finally{setProcessing(false);}}}/></label>
 {photo&&<p role="status">تصویر برای ارسال آماده است.</p>}{error&&<p role="alert">{error}</p>}
 <button type="submit" className="primary-button" disabled={disabled||processing||!validCatalogRequest(payload)}>ارسال برای بررسی</button>
 <button type="button" className="seller-commerce__refresh" disabled={disabled} onClick={()=>{setOpen(false);setPhoto("");}}>انصراف</button>
 </form>;
}
