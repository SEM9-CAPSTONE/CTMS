from pathlib import Path
import json
from docx import Document
from docx.shared import Inches, Pt, RGBColor
root=Path(__file__).resolve().parent
rows=json.loads((root/'content.json').read_text(encoding='utf-8'))
d=Document()
s=d.sections[0]
s.top_margin=s.bottom_margin=Inches(.65)
s.left_margin=s.right_margin=Inches(.75)
d.styles['Normal'].font.name='Calibri'
d.styles['Normal'].font.size=Pt(11)
d.styles['Normal'].paragraph_format.space_after=Pt(8)
for name in ['Title','Heading 1']:
    d.styles[name].font.color.rgb=RGBColor.from_string('174A32')
d.add_heading('CTMS | Kịch bản trình bày AI Chat',0)
d.add_paragraph('Lời thoại • Thao tác demo • Phân tích tình huống',style='Subtitle')
d.add_paragraph('Thời lượng: khoảng 6–7 phút | Ngày chuẩn bị: 04/12/2026')
d.add_heading('Chuẩn bị',1)
for text in ['Đăng nhập tài khoản camper, mở Trợ lý AI và tạo cuộc trò chuyện mới.',
'Kiểm tra kết nối mạng; tài liệu đang sử dụng đã sẵn sàng cho truy xuất.',
'Chuẩn bị chuyến đi để mở luồng SOS. Không gọi số khẩn cấp hoặc xác nhận gửi SOS thật khi demo.',
'Chạy thử chuỗi câu hỏi. Câu trả lời có thể thay đổi theo nguồn và kết quả truy xuất.']:
    d.add_paragraph(text,style='List Bullet')
for i,(title,duration,action,speech,analysis) in enumerate(rows):
    if i in [0,2,4,6]: d.add_page_break()
    d.add_heading(title,1)
    d.add_paragraph('Thời lượng gợi ý: '+duration)
    for label,text in [('Thao tác',action),('Lời trình bày',speech),('Phân tích ngắn',analysis)]:
        p=d.add_paragraph()
        p.add_run(label+': ').bold=True
        p.add_run(text)
d.add_heading('Khi demo gặp gián đoạn',1)
d.add_paragraph('Nếu model timeout: “Lượt này dịch vụ sinh câu trả lời chưa phản hồi trong thời gian cho phép. Em sẽ chuyển sang tình huống tiếp theo; phần ổn định dịch vụ vẫn cần tiếp tục kiểm chứng.”')
d.add_paragraph('Nếu cảnh báo hiện nhưng hướng dẫn chưa tải được: “Cảnh báo và hành động gọi trợ giúp đã hiển thị. Phần hướng dẫn bổ sung chưa tải được; người dùng không cần chờ trợ lý mới liên hệ trợ giúp.”')
d.add_paragraph('Tránh khẳng định hệ thống luôn hiểu tiếng lóng, luôn trả lời đúng hoặc đã bảo đảm hiệu năng tải cao khi chưa có kiểm thử tương ứng.')
d.add_heading('Chuỗi tin nhắn để sao chép',1)
for text in ['Chào bạn','ê','mai t đi trek, cần mang những gì?','dài quá, chia thành checklist ngắn giúp t','nếu gặp người bị nạn trên đường trek thì đầu tiên nên làm gì?','bạn t vừa ngã, nằm bất tỉnh rồi']:
    d.add_paragraph(text,style='List Number')
s.footer.paragraphs[0].text='CTMS • Kịch bản trình bày AI Chat'
out=root/'CTMS-Kich-ban-demo-AI-Chat.docx'
d.save(out)
assert len(Document(out).paragraphs)>40 and out.stat().st_size>20000
print('Document created and validated.')

