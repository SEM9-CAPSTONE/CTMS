import type { MigrationInterface, QueryRunner } from "typeorm";

export class TrackOfflinePackageWeatherEvidence1799400000000 implements MigrationInterface {
	async up(runner: QueryRunner): Promise<void> {
		await runner.query(`
			CREATE FUNCTION capture_offline_package_weather_change() RETURNS trigger LANGUAGE plpgsql AS $$
			DECLARE affected uuid;
			BEGIN
				IF TG_OP='UPDATE' THEN
					IF (to_jsonb(OLD) - ARRAY['checked_at','provider_response','advice_text','advice_actions',
						'advice_generated_at','ai_risk_level','ai_reviewed_at'])
						IS NOT DISTINCT FROM
						(to_jsonb(NEW) - ARRAY['checked_at','provider_response','advice_text','advice_actions',
						'advice_generated_at','ai_risk_level','ai_reviewed_at'])
						AND NOT (OLD.checked_at < clock_timestamp()-interval '6 hours'
							AND NEW.checked_at >= clock_timestamp()-interval '6 hours')
					THEN RETURN NULL; END IF;
				END IF;
				affected := CASE WHEN TG_OP='DELETE' THEN OLD.trip_id ELSE NEW.trip_id END;
				INSERT INTO offline_package_impacts(trip_id,source_reference,change_context)
				SELECT id,'trip-weather:' || txid_current()::text,
					jsonb_build_object('sourceTable','trip_weather_forecasts')
				FROM trips WHERE id=affected AND status='published'
				ON CONFLICT DO NOTHING;
				RETURN NULL;
			END $$;
			CREATE TRIGGER offline_package_weather_evidence AFTER INSERT OR UPDATE OR DELETE ON trip_weather_forecasts
			FOR EACH ROW EXECUTE FUNCTION capture_offline_package_weather_change();
		`);
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query(`
			DROP TRIGGER offline_package_weather_evidence ON trip_weather_forecasts;
			DROP FUNCTION capture_offline_package_weather_change();
		`);
	}
}
