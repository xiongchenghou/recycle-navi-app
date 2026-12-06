import { transitionVisit } from './visitWorkflow.mjs';

export function transferVisit(visit,destination,context={}) {
  if(!visit)throw new Error('来場が見つかりません。作業一覧を確認してください。');
  if(context.offline||context.conflict)throw new Error('通信・更新状態を確認してください。来場の状態は変更していません。');
  if(context.expected&&context.expected!==JSON.stringify(visit))throw new Error('来場が更新されました。最新の状態を確認して、操作し直してください。');
  if(!['work','waiting'].includes(destination))throw new Error('移動先を確認してください。');
  return transitionVisit(visit,destination==='waiting'?'submit':'withdraw',context);
}

export const boardTransferCopy = {
  ja:{submit:{title:'内場へ送信しますか？',action:'内場へ送信',description:'内場の受付待ちに変更します。品目・重量・車両情報は保持されます。'},withdraw:{title:'内場への提出を取り下げますか？',action:'提出を取り下げる',description:'内場の受付待ちを解除し、現場作業中に戻します。明細は削除されません。'},cancel:'キャンセル',close:'閉じる',blocked:'この操作はできません'},
  zh:{submit:{title:'确认送内场？',action:'送内场',description:'转为等待内场接手，保留品目、重量和车辆信息。'},withdraw:{title:'确认撤回提交？',action:'撤回提交',description:'取消等待内场接手，恢复现场作业状态。明细不会删除。'},cancel:'取消',close:'关闭',blocked:'无法执行此操作'},
  en:{submit:{title:'Send to office?',action:'Send to office',description:'Move to the office queue. Items, weights and vehicle details will be retained.'},withdraw:{title:'Withdraw submission?',action:'Withdraw submission',description:'Remove from the office queue and resume field work. Recorded items will not be deleted.'},cancel:'Cancel',close:'Close',blocked:'This action is unavailable'},
  vi:{submit:{title:'Gửi văn phòng?',action:'Gửi văn phòng',description:'Chuyển sang hàng chờ của văn phòng. Hạng mục, khối lượng và thông tin xe được giữ nguyên.'},withdraw:{title:'Rút lại việc gửi?',action:'Rút lại',description:'Bỏ khỏi hàng chờ của văn phòng và quay lại làm việc tại bãi. Chi tiết đã ghi không bị xóa.'},cancel:'Hủy',close:'Đóng',blocked:'Không thể thực hiện thao tác này'},
};
