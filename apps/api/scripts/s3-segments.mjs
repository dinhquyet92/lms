// Chạy khi STORAGE_DRIVER=s3 (ví dụ SeaweedFS hoặc MinIO ở 127.0.0.1:8333, bucket lms), sau prisma db seed.
// node scripts/s3-segments.mjs signed   (API chạy với MEDIA_SEGMENTS=signed)
// node scripts/s3-segments.mjs cdn      (API chạy với MEDIA_CDN_BASE=https://cdn.example.vn/)
const API='http://127.0.0.1:4000';
let pass=0,fail=0;const ok=(c,n,x)=>{if(c){pass++;console.log('  ✓',n)}else{fail++;console.log('  ✗',n,JSON.stringify(x??'').slice(0,300))}};
let cookie='';const ip='10.77.2.'+Math.floor(Math.random()*200);
const call=async(m,p,b)=>{const r=await fetch(API+p,{method:m,headers:{cookie,'x-forwarded-for':ip,'x-lms-csrf':'1',...(b?{'content-type':'application/json'}:{})},body:b?JSON.stringify(b):undefined});const sc=r.headers.get('set-cookie');if(sc)cookie=sc.split(';')[0];const t=await r.text();try{return{status:r.status,body:JSON.parse(t)}}catch{return{status:r.status,body:t}}};
const r=await call('POST','/auth/login',{email:'hocvien@demo.vn',password:'Demo@1234'});ok(r.status===201,'học viên đăng nhập',r.body);
const SEC='nhap-mon-an-toan-thong-tin';await call('POST',`/courses/${SEC}/enroll-free`);
const learn=await call('GET',`/learn/${SEC}`);const v=learn.body.sections.flatMap(s=>s.lessons).find(l=>l.kind==='VIDEO');
const les=await call('GET',`/learn/${SEC}/lessons/${v.id}`);
const master=await call('GET',les.body.playlistUrl.replace('/api',''));
const vp='/media/'+String(master.body).split('\n').find(x=>x.includes('index.m3u8')).split('/media/')[1];
const variant=String((await call('GET',vp)).body);
const segs=variant.split('\n').filter(x=>x.includes('seg_'));
const mode=process.argv[2];
if(mode==='signed'){
  ok(segs.length>0&&segs.every(s=>/^http:\/\/127\.0\.0\.1:8333\/lms\/hls\/.*seg_\d+\.ts\?.*X-Amz-Signature=/.test(s)),'đoạn video trỏ thẳng tới kho, có chữ ký',segs[0]);
  ok(/URI="\/api\/media\/.*\/key\?t=/.test(variant),'khóa giải mã vẫn đi qua API',variant.slice(0,300));
  const g=await fetch(segs[0]);ok(g.status===200&&(await g.arrayBuffer()).byteLength>1000,'tải được đoạn thẳng từ kho',g.status);
  const g2=await fetch(segs[0].replace(/X-Amz-Signature=[0-9a-f]+/,'X-Amz-Signature='+'1'.repeat(64)));ok(g2.status===403,'chữ ký sai bị kho chặn',g2.status);
  const plain=segs[0].split('?')[0];const g3=await fetch(plain);ok(g3.status===403,'không chữ ký không đọc được kho',g3.status);
} else {
  ok(segs.every(s=>s.startsWith('https://cdn.example.vn/hls/')&&!s.includes('?')),'đoạn video trỏ tới CDN',segs[0]);
}
console.log(`Kết quả: ${pass} đạt, ${fail} lỗi`);
