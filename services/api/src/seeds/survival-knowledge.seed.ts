import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { DataSource } from "typeorm";
import {
	ChunkSetStatus,
	EMBEDDING_DIMENSIONS,
	MAX_TOKENS,
	chunkConfiguration,
} from "../modules/knowledge-chunks/knowledge-chunks.types";
import {
	Classification,
	DocumentStatus,
	MedicalStatus,
	RightsStatus,
	type SourceMetadata,
	type SourceRights,
} from "../modules/survival-documents/survival-documents.types";

interface SeedChunk {
	headings: string[];
	content: string;
}

interface SeedSurvivalDoc {
	filename: string;
	metadata: SourceMetadata;
	chunks: SeedChunk[];
}

const SEED_DOCUMENTS: SeedSurvivalDoc[] = [
	{
		filename: "cam-nang-trang-bi-va-dinh-huong-trekking.pdf",
		metadata: {
			sourceTitle: "Cẩm nang chuẩn bị trang bị và kỹ năng định hướng leo núi rừng",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/cam-nang-trang-bi-dinh-huong-trekking.pdf",
			classification: Classification.TREKKING_SAFETY,
			locale: "vi",
			sourcePublishedAt: "2026-01-15",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu hướng dẫn an toàn dã ngoại phát hành theo giấy phép mở CC BY-SA 4.0 cho cả trực tuyến và ngoại tuyến.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["1. Đóng gói ba lô và phân bổ trọng lượng"],
				content:
					"Chọn ba lô 20–30L cho cung đi về trong ngày và 40–55L cho hành trình qua đêm, có đai hông trợ lực. " +
					"Xếp đồ nhẹ và ít dùng (túi ngủ, quần áo khô dự phòng) ở đáy ba lô; đặt đồ nặng (nước, thực phẩm, lều) áp sát lưng ở tầng giữa để giữ trọng tâm cân bằng; " +
					"để vật dụng cần lấy nhanh (áo mưa, đèn pin đội đầu, còi, bộ sơ cứu, bản đồ) ở nắp trên hoặc túi hông. " +
					"Bọc toàn bộ quần áo và thiết bị điện tử trong túi chống thấm hoặc túi zip để tránh ướt khi mưa rừng hoặc lội suối.",
			},
			{
				headings: ["2. Chọn giày, tất và trang phục 3 lớp khi trekking"],
				content:
					"Mang giày trekking có đế gai sâu bám bùn đá, mũi cứng bảo vệ ngón chân và dư khoảng 0,5–1 cm ở mũi giày để không dập móng khi xuống dốc. " +
					"Đi làm quen giày mới ít nhất 2–3 buổi trước chuyến đi. Dùng tất len merino hoặc sợi tổng hợp thoát ẩm nhanh, mang thêm 1–2 đôi dự phòng và tránh tất cotton dày giữ nước. " +
					"Áp dụng nguyên tắc trang phục 3 lớp: lớp trong thấm hút mồ hôi nhanh khô; lớp giữa giữ ấm (áo nỉ hoặc áo phao nhẹ); lớp ngoài cản gió chống thấm kèm áo mưa bộ gọn nhẹ.",
			},
			{
				headings: ["3. Dựng trại, chọn vị trí hạ trại và lều ngủ an toàn"],
				content:
					"Ưu tiên dựng lều trên nền đất cao, phẳng, thoát nước tốt và cách xa lòng suối cạn hoặc mép sông tối thiểu 50 mét để tránh lũ quét ban đêm. " +
					"Kiểm tra phía trên đầu trước khi cắm trại, không dựng lều dưới cây cổ thụ khô mục, cành gãy hoặc dưới chân vách đá dễ sạt lở. " +
					"Luôn sử dụng tấm lót cách nhiệt (xốp hoặc hơi) dưới túi ngủ để ngăn mất nhiệt xuống nền đất lạnh và căng đầy đủ dây chằng gió, tấm phủ mưa ngoài.",
			},
			{
				headings: ["4. Đọc bản đồ địa hình và sử dụng la bàn cơ bản"],
				content:
					"Trên bản đồ địa hình, các đường đồng mức càng sát nhau biểu thị sườn dốc đứng; đường đồng mức thưa biểu thị vùng bằng phẳng. " +
					"Đường đồng mức tạo hình chữ V hướng lên vùng cao thường là khe suối hoặc thung lũng; hình chữ U hướng xuống thấp là sống núi. " +
					"Khi dùng la bàn, đặt la bàn phẳng cách xa vật kim loại và điện thoại, xoay vòng chia độ để kim đỏ trùng hướng Bắc từ rồi xoay bản đồ khớp hướng thực địa.",
			},
			{
				headings: ["5. Xử lý khi bị lạc đường trong rừng (Quy tắc STOP)"],
				content:
					"Khi nhận ra bị lạc đường hoặc tách đoàn, lập tức áp dụng quy tắc STOP: " +
					"1) S - Stop (Dừng lại): Ngừng đi tiếp ngay để không lạc sâu hơn và tránh hoảng loạn. " +
					"2) T - Think (Suy nghĩ): Giữ bình tĩnh, nhớ lại mốc đường mòn, ngã rẽ hoặc điểm dừng (checkpoint) cuối cùng đã thấy. " +
					"3) O - Observe (Quan sát): Kiểm tra bản đồ ngoại tuyến, định vị GPS, lượng nước, đèn pin, áo ấm và thời gian còn lại trước khi trời tối. " +
					"4) P - Plan (Lập kế hoạch): Nếu không chắc chắn 100% đường quay lại mốc cũ, hãy ở yên tại vị trí thoáng, an toàn, thổi còi 3 tiếng ngắn lặp lại cách nhau 1 phút và chuẩn bị trú ẩn trước khi trời tối.",
			},
		],
	},
	{
		filename: "huong-dan-tim-va-loc-nuoc-an-toan-da-ngoai.pdf",
		metadata: {
			sourceTitle: "Hướng dẫn tìm nguồn nước và lọc nước an toàn khi dã ngoại",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/huong-dan-loc-nuoc-an-toan-da-ngoai.pdf",
			classification: Classification.WATER_SAFETY,
			locale: "vi",
			sourcePublishedAt: "2026-01-20",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu hướng dẫn xử lý nước sinh tồn phát hành theo giấy phép mở CC BY-SA 4.0 cho trực tuyến và ngoại tuyến.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["1. Lựa chọn nguồn nước tự nhiên và nguyên tắc an toàn"],
				content:
					"Ưu tiên lấy nước từ dòng suối chảy xiết ở thượng nguồn, khe nước trong chảy ra từ vách đá hoặc nước mưa hứng trực tiếp. " +
					"Tránh lấy nước từ ao tù, vũng nước đọng, nguồn nước có mùi lạ, váng dầu, gần bãi chăn thả gia súc hoặc khu vực khai thác khoáng sản. " +
					"Kể cả nước suối nhìn trong vắt vẫn có thể chứa vi khuẩn, ký sinh trùng Giardia hoặc Cryptosporidium, nên luôn phải xử lý trước khi uống.",
			},
			{
				headings: ["2. Khử trùng nước bằng phương pháp đun sôi"],
				content:
					"Đun sôi là phương pháp diệt vi khuẩn, virus và ký sinh trùng đáng tin cậy nhất ngoài tự nhiên. " +
					"1) Nếu nước đục, lọc sơ qua khăn vải sạch, áo thun hoặc giấy lọc cà phê để loại bỏ cặn đất và lá mục trước khi đun. " +
					"2) Đun nước đến khi sôi bùng (bong bóng lớn nổi mạnh liên tục) và duy trì sôi ít nhất 1 phút ở độ cao dưới 2.000m, hoặc ít nhất 3 phút ở vùng núi cao trên 2.000m. " +
					"3) Để nguội tự nhiên trong bình sạch đậy kín trước khi uống; có thể lắc nhẹ hoặc rót qua lại giữa hai bình sạch để giảm mùi nồng.",
			},
			{
				headings: ["3. Lọc nước cơ học và khử trùng hóa học (Clo / I-ốt)"],
				content:
					"Khi không có bếp hoặc củi để đun sôi: " +
					"1) Bộ lọc cầm tay (màng lọc rỗng 0,1–0,2 micron) loại bỏ hiệu quả vi khuẩn và ký sinh trùng; lưu ý không để lõi lọc bị đóng băng và rửa ngược định kỳ theo hướng dẫn nhà sản xuất. " +
					"2) Viên khử trùng Chlorine Dioxide hoặc Clo/I-ốt: cho đúng hướng dẫn trên bao bì vào nước đã lọc cặn, lắc đều và chờ đủ thời gian tiếp xúc (thường 30 phút cho vi khuẩn/virus, lâu hơn khi nước lạnh hoặc đục). " +
					"3) Bộ lọc tự chế bằng chai nhựa xếp lớp vải sạch, than củi nghiền nhỏ, cát mịn và sỏi chỉ giúp làm trong nước, KHÔNG diệt được mầm bệnh nên vẫn bắt buộc phải đun sôi hoặc khử trùng sau khi lọc.",
			},
			{
				headings: ["4. Phòng tránh mất nước và bù điện giải khi leo núi"],
				content:
					"Uống nước từng ngụm nhỏ đều đặn mỗi 15–20 phút thay vì đợi đến khi quá khát mới uống nhiều cùng lúc. " +
					"Trung bình cần khoảng 0,5 lít nước mỗi giờ vận động vừa, tăng lên 0,75–1 lít/giờ khi leo dốc nắng nóng. " +
					"Dấu hiệu sớm của mất nước gồm khô miệng, đau đầu nhẹ, mệt mỏi, chuột rút và nước tiểu màu vàng sậm. " +
					"Khi ra nhiều mồ hôi trên chặng dài, bổ sung thêm gói oresol hoặc viên điện giải pha đúng tỷ lệ để bù muối khoáng và phòng chuột rút.",
			},
		],
	},
	{
		filename: "so-tay-so-cuu-co-ban-khi-trekking-va-sinh-ton.pdf",
		metadata: {
			sourceTitle: "Sổ tay sơ cứu cơ bản khi trekking và sinh tồn nơi hoang dã",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/so-tay-so-cuu-co-ban-trekking.pdf",
			classification: Classification.FIRST_AID,
			locale: "vi",
			sourcePublishedAt: "2026-01-25",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu sơ cứu cơ bản nơi hoang dã được rà soát nội dung an toàn và phát hành theo CC BY-SA 4.0.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["1. Sơ cứu khi bị rắn cắn trong rừng"],
				content:
					"Nếu nghi ngờ bị rắn độc cắn, cần coi là tình huống khẩn cấp và liên hệ cấp cứu / cứu hộ (115) ngay lập tức. " +
					"Các bước sơ cứu đúng trong khi chờ đưa tới cơ sở y tế: " +
					"1) Đưa nạn nhân ra xa khu vực có rắn, giữ bình tĩnh và hạn chế tối đa cử động để làm chậm tốc độ lan truyền nọc độc. " +
					"2) Tháo bỏ ngay nhẫn, đồng hồ, vòng tay hoặc giày chật quanh chi bị cắn trước khi sưng phù. " +
					"3) Rửa nhẹ vùng vết cắn bằng nước sạch, băng cố định nhẹ và nẹp bất động chi bị cắn ở vị trí ngang hoặc thấp hơn tim. " +
					"4) Ghi nhớ thời điểm bị cắn và hình dáng/màu sắc con rắn (nếu nhìn thấy an toàn) để báo bác sĩ. " +
					"TUYỆT ĐỐI KHÔNG rạch vết cắn, KHÔNG dùng miệng hút nọc độc, KHÔNG ga-rô siết chặt làm hoại tử chi, KHÔNG đắp lá cây và KHÔNG cho nạn nhân uống rượu hoặc cà phê.",
			},
			{
				headings: ["2. Sơ cứu vết thương chảy máu và phòng nhiễm trùng"],
				content:
					"Với vết thương chảy máu nhiều, gọi cấp cứu ngay và thực hiện cầm máu trực tiếp: " +
					"1) Đeo găng tay y tế hoặc dùng túi sạch che tay nếu có, đặt gạc vô trùng hoặc vải sạch ép trực tiếp, mạnh và liên tục lên miệng vết thương trong ít nhất 10–15 phút. " +
					"2) Nếu máu thấm qua gạc, KHÔNG giật bỏ lớp gạc cũ mà đắp chồng thêm lớp gạc mới lên trên và tiếp tục ép chặt. " +
					"3) Với vết trầy xước nhỏ đã cầm máu: rửa sạch đất cát dưới vòi nước sạch hoặc nước muối sinh lý, sát khuẩn nhẹ quanh rìa vết thương rồi băng kín bằng gạc sạch, thay băng hằng ngày.",
			},
			{
				headings: ["3. Xử lý bong gân cổ chân, chuột rút và phồng rộp chân"],
				content:
					"Khi bị bong gân cổ chân trên đường trek, áp dụng nguyên tắc RICE: " +
					"1) Rest (Nghỉ ngơi): Dừng di chuyển và tránh tì trọng lượng lên chân đau. " +
					"2) Ice (Chườm lạnh): Chườm lạnh bằng nước suối mát hoặc túi chườm bọc vải 15–20 phút mỗi lần để giảm sưng. " +
					"3) Compression (Băng ép): Quấn băng thun vừa phải từ bàn chân lên cổ chân, kiểm tra đầu ngón chân không bị tím tái hay tê bì. " +
					"4) Elevation (Kê cao): Kê chân cao hơn mức tim khi nghỉ. " +
					"Với phồng rộp chân (blister): không tự ý cắt bỏ lớp da phồng; rửa sạch, dán miếng đệm bảo vệ (moleskin/hydrocolloid) để giảm ma sát và đổi tất khô.",
			},
			{
				headings: ["4. Phòng ngừa và xử lý hạ thân nhiệt (Hypothermia)"],
				content:
					"Hạ thân nhiệt xảy ra khi cơ thể mất nhiệt nhanh hơn khả năng sinh nhiệt, thường gặp khi gặp mưa lạnh, gió lớn hoặc quần áo ướt. " +
					"Dấu hiệu: run rẩy dữ dội, nói lắp, lú lẫn, cử động tay vụng về, buồn ngủ bất thường. " +
					"Các bước xử lý: " +
					"1) Di chuyển nạn nhân vào nơi kín gió, đặt cách ly khỏi mặt đất lạnh bằng tấm lót cách nhiệt. " +
					"2) Nhẹ nhàng thay bỏ quần áo ướt, lau khô người và bọc kín bằng quần áo khô, túi ngủ và chăn giữ nhiệt khẩn cấp (space blanket), che ấm vùng đầu và cổ. " +
					"3) Làm ấm từ từ vùng trung tâm (ngực, cổ, nách, bẹn) bằng chai nước ấm bọc vải; nếu nạn nhân tỉnh táo hoàn toàn, cho uống từng ngụm nước ấm ngọt. " +
					"4) KHÔNG chà xát mạnh tay chân, KHÔNG cho uống rượu bia; nếu nạn nhân lơ mơ hoặc ngừng run, coi là tình huống cấp cứu đe dọa tính mạng.",
			},
			{
				headings: ["5. Xử lý say nắng, kiệt sức vì nhiệt (Heat Exhaustion & Heat Stroke)"],
				content:
					"Dấu hiệu kiệt sức vì nhiệt: vã mồ hôi nhiều, hoa mắt, buồn nôn, đau đầu, mạch nhanh, mệt lả. " +
					"Cách xử lý: " +
					"1) Đưa ngay nạn nhân vào chỗ râm mát, tháo ba lô và nới lỏng quần áo. " +
					"2) Làm mát cơ thể bằng cách đắp khăn ướt lên cổ, nách, bẹn, trán kết hợp quạt gió liên tục. " +
					"3) Nếu nạn nhân tỉnh táo, cho uống từng ngụm nhỏ nước mát hoặc dung dịch điện giải. " +
					"CẢNH BÁO SỐC NHIỆT (Heat Stroke): nếu nạn nhân lú lẫn, co giật, ngất xỉu, da nóng rực hoặc thân nhiệt rất cao, cần làm mát tích cực ngay lập tức và gọi cấp cứu (115) khẩn cấp.",
			},
			{
				headings: ["6. Xử lý khi bị vắt rừng bám, ong đốt và côn trùng cắn"],
				content:
					"Khi bị vắt cắn: không giật mạnh làm đứt đầu vắt gây nhiễm trùng; dùng móng tay, cạnh thẻ cứng đẩy nhẹ phần đầu bám (miệng hút) cho nhả ra hoặc chấm chút nước muối/cồn xung quanh. Rửa sạch vết cắn và băng gạc nhẹ vì chất chống đông của vắt khiến máu rỉ lâu hơn bình thường. " +
					"Khi bị ong đốt: di chuyển nhanh khỏi khu vực tổ ong; nếu còn ngòi ong trên da, gạt nhẹ bằng cạnh thẻ cứng (không dùng nhíp bóp túi nọc), rửa sạch và chườm mát giảm sưng. " +
					"Theo dõi sát dấu hiệu sốc phản vệ (khó thở, sưng môi/mắt, nổi mề đay toàn thân, chóng mặt): nếu xuất hiện, phải gọi cấp cứu ngay lập tức.",
			},
		],
	},
	{
		filename: "phong-tranh-thien-tai-lu-quet-sat-lo-va-giong-set.pdf",
		metadata: {
			sourceTitle: "Phòng tránh thiên tai, giông sét, lũ quét và sạt lở đất vùng núi",
			publisher: "Ban Hướng dẫn An toàn Dã ngoại DiTrek",
			sourceUrl: "https://ditrek.vn/tai-lieu/phong-tranh-lu-quet-sat-lo-giong-set.pdf",
			classification: Classification.NATURAL_HAZARDS,
			locale: "vi",
			sourcePublishedAt: "2026-02-01",
			retrievedAt: "2026-06-01",
			licenseType: "CC BY-SA 4.0",
			licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
			permissionEvidence:
				"Tài liệu hướng dẫn phòng tránh thiên tai miền núi theo giấy phép mở CC BY-SA 4.0 cho cả trực tuyến và ngoại tuyến.",
			attribution: "Ban Hướng dẫn An toàn Dã ngoại DiTrek (CC BY-SA 4.0)",
		},
		chunks: [
			{
				headings: ["1. Nhận biết và ứng phó lũ quét, lũ ống khi vượt suối"],
				content:
					"Dấu hiệu sắp có lũ quét hoặc lũ ống: mưa lớn kéo dài ở thượng nguồn (kể cả nơi bạn đứng chưa mưa), nước suối đột ngột chuyển màu đục ngầu, mực nước dâng nhanh, cuốn theo nhiều cành cây rác mục và có tiếng ầm ầm từ phía đầu nguồn. " +
					"Cách ứng phó: " +
					"1) Lập tức rời khỏi lòng suối, khe cạn và di chuyển vuông góc lên sườn đồi cao, ổn định. " +
					"2) Tuyệt đối KHÔNG cố băng qua dòng suối chảy xiết khi nước ngập quá đầu gối hoặc nước đục không thấy đáy. " +
					"3) Nếu buộc phải vượt suối an toàn ở mực nước nông: tháo khóa đai hông và đai ngực ba lô để dễ thoát thân nếu trượt chân, mang giày bám nước, dùng gậy trekking dò đáy và đi chéo xuôi dòng.",
			},
			{
				headings: ["2. Nhận biết nguy cơ sạt lở đất và chọn nơi trú ẩn"],
				content:
					"Dấu hiệu cảnh báo sạt lở đất vùng núi: xuất hiện vết nứt mới trên sườn dốc hoặc mặt đường mòn, cây cối nghiêng bất thường, đất đá nhỏ lăn liên tục từ ta-luy dương, có tiếng rạn nứt hoặc tiếng rền dưới mặt đất sau mưa lớn kéo dài. " +
					"Cách xử lý: " +
					"1) Tránh xa chân vách đất dốc, bờ taluy cắt ngang đường và khe tụ thủy. " +
					"2) Di chuyển nhanh theo phương ngang ra khỏi hướng trượt của khối đất đá đến vùng đất cao có nền đá vững hoặc rừng cây rễ sâu ổn định. " +
					"3) Không quay lại khu vực vừa sạt lở vì các đợt trượt thứ cấp thường xảy ra ngay sau đó.",
			},
			{
				headings: ["3. Kỹ năng phòng tránh sét đánh khi trekking trên núi"],
				content:
					"Khi thấy mây dông đen kéo tới và nghe tiếng sấm (quy tắc 30/30: khoảng cách giữa chớp và sấm dưới 30 giây là vùng nguy hiểm): " +
					"1) Rời ngay đỉnh núi, sống núi trọc, khoảng đất trống rộng, mặt nước mở và tránh đứng dưới gốc cây cao đơn độc. " +
					"2) Di chuyển xuống khu vực thấp hơn có tán rừng cây thấp đồng đều; tránh xa các vật kim loại (gậy trekking, khung lều kim loại, dây cáp). " +
					"3) Nếu không có nơi trú ẩn kiên cố và cảm thấy tóc dựng đứng hoặc không khí tê rần: ngồi xổm khép hai chân sát nhau trên tấm lót cách nhiệt hoặc ba lô khô, cúi đầu che tai, hạn chế tối đa diện tích tiếp xúc mặt đất và tuyệt đối KHÔNG nằm bẹt xuống đất. Các thành viên nên tản ra cách nhau ít nhất 5–10 mét.",
			},
			{
				headings: ["4. Phát tín hiệu cầu cứu quốc tế và duy trì sinh tồn khi chờ cứu hộ"],
				content:
					"Tín hiệu cầu cứu quốc tế tiêu chuẩn dựa trên quy tắc số 3 (3 tín hiệu liên tiếp, dừng nghỉ rồi lặp lại): " +
					"1) Âm thanh: thổi 3 tiếng còi dài rõ ràng, nghỉ 1 phút rồi lặp lại (tiết kiệm sức hơn la hét và vang xa hơn nhiều). " +
					"2) Ánh sáng ban đêm: nháy đèn pin 3 lần liên tiếp hướng về khu vực tìm kiếm hoặc trực thăng. " +
					"3) Ban ngày: dùng gương tín hiệu hoặc vật phản quang, trải áo mưa / chăn sinh tồn màu sáng (cam, vàng, bạc) ở khoảng trống dễ nhìn từ trên cao. " +
					"Trong thời gian chờ cứu hộ, ưu tiên theo thứ tự: giữ nơi trú ẩn khô ráo chống hạ thân nhiệt → giữ đủ nước uống → tiết kiệm pin điện thoại (bật chế độ máy bay, chỉ bật lại khi kiểm tra sóng hoặc gửi tọa độ GPS).",
			},
		],
	},
];

function configHash(configuration: ReturnType<typeof chunkConfiguration>): string {
	const identity = {
		...(configuration.verification_revision !== undefined
			? { verification_revision: configuration.verification_revision }
			: {}),
		pipeline_version: configuration.pipeline_version,
		embedding_model: configuration.embedding_model,
		embedding_revision: configuration.embedding_revision,
		embedding_dimensions: configuration.embedding_dimensions,
		max_tokens: configuration.max_tokens,
	};
	return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

function deterministicUnitEmbedding(seedText: string, dimensions = EMBEDDING_DIMENSIONS): number[] {
	const raw: number[] = [];
	let counter = 0;
	while (raw.length < dimensions) {
		const digest = createHash("sha256").update(seedText).update(`:${counter++}`).digest();
		for (let i = 0; i + 1 < digest.length && raw.length < dimensions; i += 2) {
			const uint16 = digest.readUInt16BE(i);
			raw.push((uint16 / 65535) * 2 - 1);
		}
	}
	const norm = Math.hypot(...raw) || 1;
	return raw.map((value) => Number((value / norm).toFixed(6)));
}

async function fetchPassageEmbeddings(
	passages: string[],
	configuration: ReturnType<typeof chunkConfiguration>
): Promise<number[][] | null> {
	const baseUrl = process.env.KNOWLEDGE_SERVICE_URL || "http://localhost:8001";
	const token = process.env.KNOWLEDGE_SERVICE_TOKEN;
	if (!token) return null;
	try {
		const response = await fetch(`${baseUrl}/passage-embeddings`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-CTMS-Knowledge-Token": token,
			},
			body: JSON.stringify({ configuration, passages }),
			signal: AbortSignal.timeout(30_000),
		});
		if (!response.ok) return null;
		const json = (await response.json()) as { embeddings?: unknown };
		if (
			Array.isArray(json.embeddings) &&
			json.embeddings.length === passages.length &&
			json.embeddings.every(
				(vec) =>
					Array.isArray(vec) &&
					vec.length === EMBEDDING_DIMENSIONS &&
					vec.every((v) => typeof v === "number" && Number.isFinite(v))
			)
		) {
			return json.embeddings as number[][];
		}
	} catch {
		// Fall back to deterministic unit vectors when ingestion service is offline.
	}
	return null;
}

async function buildMinimalPdf(title: string, pageCount: number): Promise<Buffer> {
	const pdf = await PDFDocument.create();
	const font = await pdf.embedFont(StandardFonts.Helvetica);
	const safeAsciiTitle = title
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.replace(/đ/g, "d")
		.replace(/Đ/g, "D")
		.replace(/[^\x20-\x7e]/g, " ");
	for (let i = 0; i < pageCount; i++) {
		const page = pdf.addPage([595, 842]);
		page.drawText(`${safeAsciiTitle} - Page ${i + 1}`, {
			x: 50,
			y: 780,
			size: 12,
			font,
		});
	}
	return Buffer.from(await pdf.save());
}

function estimateTokenCount(text: string): number {
	const words = text.trim().split(/\s+/).filter(Boolean).length;
	return Math.max(10, Math.min(MAX_TOKENS - 20, Math.ceil(words * 1.4)));
}

async function seedSurvivalKnowledge(): Promise<void> {
	for (const candidate of ["../../.env", ".env"]) {
		const envPath = resolve(candidate);
		if (existsSync(envPath)) process.loadEnvFile(envPath);
	}

	const databaseUrl = process.env.DATABASE_URL ?? "postgresql://ctms:ctms@localhost:5432/ctms";
	const storageRoot = resolve(
		process.env.SURVIVAL_DOCUMENT_STORAGE_ROOT ?? ".private-survival-documents"
	);
	await mkdir(storageRoot, { recursive: true });

	const db = new DataSource({ type: "postgres", url: databaseUrl });
	await db.initialize();

	try {
		const [admin]: Array<{ id: string }> = await db.query(
			`SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1`
		);
		if (!admin) {
			throw new Error("Không tìm thấy tài khoản admin trong DB. Hãy chạy seed người dùng trước.");
		}

		const configuration = chunkConfiguration();
		const hash = configHash(configuration);
		const now = new Date().toISOString();

		const rights: SourceRights = {
			rightsReviewStatus: RightsStatus.PERMITTED,
			sourceReviewConfirmed: true,
			internalRagUseAllowed: true,
			offlineRedistributionAllowed: true,
			offlineTextRedistributionAllowed: true,
			translationAllowed: true,
			medicalContentReviewStatus: MedicalStatus.APPROVED,
			evidence:
				"Đã rà soát bản quyền mở CC BY-SA 4.0 và xác minh nội dung an toàn sinh tồn cho chế độ trực tuyến và ngoại tuyến.",
		};

		let insertedDocs = 0;
		let insertedChunks = 0;

		for (const doc of SEED_DOCUMENTS) {
			const existing: Array<{ id: string }> = await db.query(
				`SELECT d.id FROM survival_documents d
				 JOIN survival_document_versions v ON v.id = d.current_published_version_id
				 WHERE v.metadata->>'sourceTitle' = $1 LIMIT 1`,
				[doc.metadata.sourceTitle]
			);

			if (existing.length > 0) {
				console.info(`[skip] Đã tồn tại tài liệu: ${doc.metadata.sourceTitle}`);
				continue;
			}

			const pdfBytes = await buildMinimalPdf(doc.metadata.sourceTitle, doc.chunks.length);
			const checksum = createHash("sha256").update(pdfBytes).digest("hex");
			const fileRef = randomUUID();
			await writeFile(resolve(storageRoot, fileRef), pdfBytes);

			const documentId = randomUUID();
			const versionId = randomUUID();
			const chunkSetId = randomUUID();

			const passages = doc.chunks.map(
				(chunk) =>
					`passage: ${doc.metadata.sourceTitle}\n${chunk.headings.join(" > ")}\n${chunk.content}`
			);
			const realEmbeddings = await fetchPassageEmbeddings(passages, configuration);
			const embeddings =
				realEmbeddings ?? passages.map((passage) => deterministicUnitEmbedding(passage));

			const qualityReport = {
				status: "PASSED",
				issues: [],
				page_count: doc.chunks.length,
				integrity: {
					revision: 0,
					complete: true,
					regions: [],
				},
			};

			await db.transaction(async (manager) => {
				await manager.query(
					`INSERT INTO survival_document_uploads(file_ref, created_at)
					 VALUES($1, $2)`,
					[fileRef, now]
				);

				await manager.query(
					`INSERT INTO survival_documents(id, revision, version_count, current_published_version_id, created_by, created_at, updated_at)
					 VALUES($1, 1, 1, NULL, $2, $3, $3)`,
					[documentId, admin.id, now]
				);

				await manager.query(
					`INSERT INTO survival_document_versions(
						id, document_id, version_number, revision, status, metadata, rights,
						file_ref, original_filename, checksum, size, content_type,
						created_by, created_at, reviewed_by, reviewed_at,
						published_by, published_at, processing_approved_at,
						knowledge_revision, preparation_confirmed_by, preparation_confirmed_at
					) VALUES (
						$1, $2, 1, 1, $3, $4::jsonb, $5::jsonb,
						$6, $7, $8, $9, 'application/pdf',
						$10, $11, $10, $11,
						$10, $11, $11,
						1, $10, $11
					)`,
					[
						versionId,
						documentId,
						DocumentStatus.PUBLISHED,
						JSON.stringify(doc.metadata),
						JSON.stringify(rights),
						fileRef,
						doc.filename,
						checksum,
						pdfBytes.length,
						admin.id,
						now,
					]
				);

				await manager.query(
					"UPDATE survival_document_uploads SET version_id = $2 WHERE file_ref = $1",
					[fileRef, versionId]
				);

				await manager.query(
					"UPDATE survival_documents SET current_published_version_id = $2, updated_at = $3 WHERE id = $1",
					[documentId, versionId, now]
				);

				await manager.query(
					`INSERT INTO knowledge_chunk_sets(
						id, document_id, document_version_id, source_version, checksum, locale,
						configuration, config_hash, status, attempts, next_attempt_at,
						quality_report, chunk_count, created_at, completed_at,
						retryable_failure, recovery_round, input_revision, source_title
					) VALUES (
						$1, $2, $3, 1, $4, $5,
						$6::jsonb, $7, $8, 1, $9,
						$10::jsonb, $11, $9, $9,
						false, 0, 1, $12
					)`,
					[
						chunkSetId,
						documentId,
						versionId,
						checksum,
						doc.metadata.locale,
						JSON.stringify(configuration),
						hash,
						ChunkSetStatus.READY,
						now,
						JSON.stringify(qualityReport),
						doc.chunks.length,
						doc.metadata.sourceTitle,
					]
				);

				for (let index = 0; index < doc.chunks.length; index++) {
					const chunk = doc.chunks[index];
					const chunkId = randomUUID();
					const metadata = {
						headings: chunk.headings,
						locations: [
							{
								page: index + 1,
								item_ref: `#/texts/${index}`,
								bbox: { l: 50, t: 740, r: 545, b: 120, coord_origin: "BOTTOMLEFT" },
							},
						],
						token_count: estimateTokenCount(chunk.content),
						source_title: doc.metadata.sourceTitle,
					};
					await manager.query(
						`INSERT INTO knowledge_chunks(
							id, chunk_set_id, document_version_id, source_version, locale,
							chunk_index, content, embedding_text, metadata, embedding
						) VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8::jsonb, $9::float8[])`,
						[
							chunkId,
							chunkSetId,
							versionId,
							doc.metadata.locale,
							index,
							chunk.content,
							passages[index],
							JSON.stringify(metadata),
							embeddings[index],
						]
					);
				}

				await manager.query(
					`INSERT INTO knowledge_chunk_publications(document_id, chunk_set_id)
					 VALUES($1, $2)
					 ON CONFLICT (document_id) DO UPDATE SET chunk_set_id = excluded.chunk_set_id`,
					[documentId, chunkSetId]
				);
			});

			insertedDocs++;
			insertedChunks += doc.chunks.length;
			console.info(
				`[ok] Đã seed "${doc.metadata.sourceTitle}" (${doc.chunks.length} chunks, ${
					realEmbeddings ? "real e5 embeddings" : "deterministic normalized embeddings"
				})`
			);
		}

		console.info(
			`Hoàn tất seed tài liệu sinh tồn: +${insertedDocs} tài liệu, +${insertedChunks} chunks.`
		);
	} finally {
		await db.destroy();
	}
}

void seedSurvivalKnowledge().catch((error: unknown) => {
	console.error("Seed tài liệu sinh tồn thất bại:", error);
	process.exitCode = 1;
});
