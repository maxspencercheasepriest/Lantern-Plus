// QR Model 2, version 5-L, byte mode, mask 0. No external service receives invite tokens.
export function inviteQR(url){
 const bytes=new TextEncoder().encode(url);if(bytes.length>106)throw Error('Invitation URL too long for QR');
 const bits=[];const put=(n,k)=>{for(let i=k-1;i>=0;i--)bits.push(n>>i&1)};
 put(4,4);put(bytes.length,8);for(const b of bytes)put(b,8);put(0,Math.min(4,864-bits.length));while(bits.length%8)bits.push(0);
 const data=[];for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((a,b)=>a*2+b,0));for(let i=0;data.length<108;i++)data.push(i%2?17:236);
 const mul=(a,b)=>{let r=0;while(b){if(b&1)r^=a;b>>=1;a=(a<<1)^((a&128)?285:0)}return r};
 let gen=[1],root=1;for(let i=0;i<26;i++){const next=Array(gen.length+1).fill(0);gen.forEach((v,j)=>{next[j]^=v;next[j+1]^=mul(v,root)});gen=next;root=mul(root,2)}
 const rem=[...data,...Array(26).fill(0)];for(let i=0;i<108;i++){const v=rem[i];for(let j=0;j<gen.length;j++)rem[i+j]^=mul(v,gen[j])}
 const stream=[...data,...rem.slice(108)].flatMap(v=>Array.from({length:8},(_,i)=>v>>(7-i)&1));
 const n=37,m=Array.from({length:n},()=>Array(n).fill(null));const set=(x,y,v)=>{if(x>=0&&y>=0&&x<n&&y<n)m[y][x]=+v};
 for(let i=0;i<n;i++){set(6,i,i%2===0);set(i,6,i%2===0)}
 for(const [x,y] of [[3,3],[33,3],[3,33]])for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const d=Math.max(Math.abs(dx),Math.abs(dy));set(x+dx,y+dy,d!==2&&d!==4)}
 for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++)set(30+x,30+y,Math.max(Math.abs(x),Math.abs(y))!==1);
 const format=0x77c4;const bit=i=>format>>i&1;
 for(let i=0;i<6;i++)set(8,i,bit(i));set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));for(let i=9;i<15;i++)set(14-i,8,bit(i));
 for(let i=0;i<8;i++)set(n-1-i,8,bit(i));for(let i=8;i<15;i++)set(8,n-15+i,bit(i));set(8,n-8,1);
 let p=0,up=true;for(let x=n-1;x>0;x-=2){if(x===6)x--;for(let j=0;j<n;j++){const y=up?n-1-j:j;for(let k=0;k<2;k++){const xx=x-k;if(m[y][xx]===null)set(xx,y,(stream[p++]||0)^((xx+y)%2===0?1:0))}}up=!up}
 const path=m.flatMap((row,y)=>row.map((v,x)=>v?'M'+(x+4)+' '+(y+4)+'h1v1h-1z':'')).join('');
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45" shape-rendering="crispEdges" role="img" aria-label="Invitation QR code"><rect width="45" height="45" fill="white"/><path fill="black" d="'+path+'"/></svg>';
}
