// 공개 저장소에 올려도 되는 값만 둡니다 (OAuth 클라이언트 ID, Drive 폴더 ID). 데이터·토큰은 넣지 않습니다.
// 클라이언트 ID는 v1·Info Manager와 공유합니다.
export const CLIENT_ID = '835174745750-7u87qdp4bic0bdpekqc2j868el4k3rp6.apps.googleusercontent.com';
export const FOLDER_ID = '1W0BfUdvozwj58fbDNSDR_vdFWo1-IxTb'; // Drive '05 CMTINFO\07 Task Manager\v2'
export const BACKUP_FOLDER_ID = '1quN18aJsFcEn6qOpXBVU3ep7MhaJEKnF'; // 위 폴더의 'backup'
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created'; // 알림 (v2.8.32): 이 앱이 만든 캘린더만 다룬다
