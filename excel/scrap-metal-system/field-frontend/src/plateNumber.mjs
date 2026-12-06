// Display only: preserve the stored serial number and visit identity.
export function formatPlateNumber(raw) {
  const digits=String(raw ?? '').replace(/\D/g,'');
  if(!digits)return '';
  if(Number(digits)===0)return '0'; // no car (order system shows a plain 0)
  return digits.length===4?`${digits.slice(0,2)}-${digits.slice(2)}`:digits.padStart(4,'・');
}
